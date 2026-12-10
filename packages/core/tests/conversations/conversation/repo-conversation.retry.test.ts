/**
 * DB-backed coverage for repo conversations (chats). In neither `unit/` (it
 * hits Postgres) nor `integration/` (they also read and seed
 * the database directly; route-level tests are in `integration/`).
 */
import { describe, expect } from "bun:test";
import { parseUuidV7 } from "@/common/contracts/uuid-v7";
import { serialTest } from "tests/utils";
import {
  createRepoConversationHarness,
  FAILURE,
} from "./repo-conversation-test-support";

describe("repo conversations: retrying", () => {
  const {
    h,
    created,
    claim,
    answer,
    fail,
    cancel,
    runsOf,
    latestOf,
    reply,
    retry,
    conversationOf,
  } = createRepoConversationHarness();

  serialTest(
    "a failed chat is retryable: a fresh run, its turn still pending, and no system message",
    async () => {
      const chat = await created("Why is the build slow?");
      const conversationId = parseUuidV7(chat.conversationId);
      await fail(chat.taskRunId);

      const retried = await retry(chat.taskId, chat.taskRunId);
      expect(retried.status).toBe(200);
      const runs = await runsOf(chat.taskId);
      expect(
        runs.map(({ turn, attempt, status }) => ({ turn, attempt, status })),
      ).toEqual([
        { turn: 1, attempt: 1, status: "failed" },
        { turn: 1, attempt: 2, status: "queued" },
      ]);
      expect(runs[1]?.sessionObjectKey ?? null).toBeNull();
      const conversation = await conversationOf(conversationId);
      expect(conversation.status).toBe("queued");
      expect(conversation.messages.map((each) => each.authorKind)).toEqual([
        "person",
      ]);
    },
  );

  serialTest(
    "a failed follow-up gives the agent the floor again with no system message",
    async () => {
      const chat = await created();
      const conversationId = parseUuidV7(chat.conversationId);
      await answer(chat.taskRunId, "First answer.");
      await reply(conversationId, "Follow-up?");
      const followUp = await latestOf(chat.conversationId);
      const claimToken = await claim(followUp.taskRunId);
      await h.workerContext(followUp.taskRunId, claimToken);
      await h.completeRun(followUp.taskRunId, claimToken, {
        status: "failed",
        errorJson: FAILURE,
      });

      expect((await retry(followUp.taskId, followUp.taskRunId)).status).toBe(
        200,
      );
      const conversation = await conversationOf(conversationId);
      expect(conversation.status).toBe("working");
      expect(
        conversation.messages.some((each) => each.authorKind === "system"),
      ).toBe(false);
    },
  );

  serialTest("a stale expectedLatestRunId gets 409", async () => {
    const chat = await created();
    await fail(chat.taskRunId);

    expect(await retry(chat.taskId, null)).toMatchObject({
      status: 409,
      code: "TASK_RETRY_STALE_RUN",
    });
    expect(await runsOf(chat.taskId)).toHaveLength(1);
  });

  serialTest("two concurrent retries produce one new run", async () => {
    const chat = await created();
    await fail(chat.taskRunId);

    const outcomes = await Promise.all([
      retry(chat.taskId, chat.taskRunId),
      retry(chat.taskId, chat.taskRunId),
    ]);
    expect(outcomes.map((each) => each.status).sort()).toEqual([200, 409]);
    expect(await runsOf(chat.taskId)).toHaveLength(2);
  });

  serialTest("a cancelled chat's Task is retried", async () => {
    const chat = await created();
    await cancel(chat.taskId);

    expect((await retry(chat.taskId, chat.taskRunId)).status).toBe(200);
    expect(
      (await runsOf(chat.taskId)).map(({ turn, attempt }) => [turn, attempt]),
    ).toEqual([
      [1, 1],
      [1, 2],
    ]);
  });

  serialTest("a succeeded chat's Task isn't retried", async () => {
    const chat = await created();
    await h.completeRun(chat.taskRunId, await claim(chat.taskRunId), {
      status: "succeeded",
      resultJson: { summary: "Checkout posts to /orders." },
    });

    expect(await retry(chat.taskId, chat.taskRunId)).toEqual({
      status: 422,
      code: "TASK_NOT_RETRYABLE",
    });
    expect(await runsOf(chat.taskId)).toHaveLength(1);
  });
});
