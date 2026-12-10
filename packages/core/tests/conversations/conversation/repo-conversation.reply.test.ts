/**
 * DB-backed coverage for repo conversations (chats). In neither `unit/` (it
 * hits Postgres) nor `integration/` (they also read and seed
 * the database directly; route-level tests are in `integration/`).
 */
import { describe, expect } from "bun:test";
import { and, asc, eq } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { conversationMessages } from "@/lib/db/schema";
import { serialTest } from "tests/utils";
import { tasksOfConversation } from "./conversation-tasks-test-support";
import { createRepoConversationHarness } from "./repo-conversation-test-support";

const deliveredTo = async (conversationId: UuidV7, taskRunId: string) =>
  await getDb()
    .select()
    .from(conversationMessages)
    .where(
      and(
        eq(conversationMessages.conversationId, conversationId),
        eq(conversationMessages.deliveredToTaskRunId, taskRunId),
      ),
    )
    .orderBy(asc(conversationMessages.id));

describe("repo conversations: replying", () => {
  const {
    h,
    create,
    created,
    latestOf,
    claim,
    answer,
    fail,
    cancel,
    runsOf,
    reply,
    conversationOf,
  } = createRepoConversationHarness();

  serialTest(
    "replies sent before delivery go into one follow-up, none lost or duplicated, and a later one waits for its attempt",
    async () => {
      const chat = await created();
      const conversationId = parseUuidV7(chat.conversationId);
      await answer(chat.taskRunId, "It goes through the cart service.");

      expect(await reply(conversationId, "Which file?")).toMatchObject({
        status: 200,
      });
      expect(await reply(conversationId, "And the tests?")).toMatchObject({
        status: 200,
      });
      const tasks = await tasksOfConversation(conversationId);
      expect(tasks.map((task) => task.status)).toEqual(["succeeded", "queued"]);
      const followUp = await latestOf(chat.conversationId);
      expect(await runsOf(followUp.taskId)).toHaveLength(1);

      const context = await h.workerContext(
        followUp.taskRunId,
        await claim(followUp.taskRunId),
      );
      expect(JSON.stringify(context)).toContain("Which file?");
      const delivered = await deliveredTo(conversationId, followUp.taskRunId);
      expect(delivered.map((each) => each.body)).toEqual([
        "Which file?",
        "And the tests?",
      ]);
      expect((await conversationOf(conversationId)).status).toBe("working");

      expect(await reply(conversationId, "Not too late?")).toEqual({
        status: 200,
        code: null,
      });
      expect(
        (await tasksOfConversation(conversationId)).map((task) => task.status),
      ).toEqual(["succeeded", "running", "waiting_for_turn"]);
      expect(
        (await conversationOf(conversationId)).messages.at(-1),
      ).toMatchObject({ body: "Not too late?" });
      expect(
        await deliveredTo(conversationId, followUp.taskRunId),
      ).toHaveLength(2);
    },
  );

  serialTest(
    "an answer ends the chat's Task and leaves the chat open for a reply",
    async () => {
      const chat = await created();
      const conversationId = parseUuidV7(chat.conversationId);

      await answer(chat.taskRunId, "It goes through the cart service.");

      expect((await runsOf(chat.taskId))[0]?.status).toBe("succeeded");
      expect((await h.loadTask(parseUuidV7(chat.taskId)))?.status).toBe(
        "succeeded",
      );
      const conversation = await conversationOf(conversationId);
      expect(conversation.status).toBe("idle");
      expect(conversation.messages.map((each) => each.authorKind)).toEqual([
        "person",
        "agent",
      ]);
      expect((await reply(conversationId, "Which file?")).status).toBe(200);
    },
  );

  serialTest("a paused turns chat takes a reply as its next turn", async () => {
    const chat = await create(undefined, undefined, undefined, 5);
    const conversationId = parseUuidV7(chat.conversationId);
    await answer(chat.taskRunId, "Which part of checkout?");
    expect((await h.loadTask(parseUuidV7(chat.taskId)))?.status).toBe(
      "waiting_for_person",
    );
    expect((await conversationOf(conversationId)).state).toBe("waiting");

    expect((await reply(conversationId, "The cart.")).status).toBe(200);

    const runs = await runsOf(chat.taskId);
    expect(
      runs.map(({ turn, attempt, status }) => ({ turn, attempt, status })),
    ).toEqual([
      { turn: 1, attempt: 1, status: "yielded" },
      { turn: 2, attempt: 1, status: "queued" },
    ]);
    expect(await tasksOfConversation(conversationId)).toHaveLength(1);
  });

  serialTest("a reply to a failed chat starts a follow-up", async () => {
    const chat = await created();
    const conversationId = parseUuidV7(chat.conversationId);
    await fail(chat.taskRunId);
    expect((await h.loadTask(parseUuidV7(chat.taskId)))?.status).toBe("failed");
    expect((await conversationOf(conversationId)).state).toBe("failed");

    expect(await reply(conversationId, "Hello?")).toEqual({
      status: 200,
      code: null,
    });
    const [failed, followUp] = await tasksOfConversation(conversationId);
    expect(failed?.status).toBe("failed");
    expect(followUp).toMatchObject({
      previousTaskId: chat.taskId,
      status: "queued",
    });
    expect((await conversationOf(conversationId)).messages).toHaveLength(2);
  });

  serialTest("a reply to an ended chat starts a follow-up", async () => {
    const chat = await created();
    const conversationId = parseUuidV7(chat.conversationId);
    await cancel(chat.taskId);
    expect((await conversationOf(conversationId)).state).toBe("ended");

    expect(await reply(conversationId, "Still there?")).toEqual({
      status: 200,
      code: null,
    });
    expect(
      (await tasksOfConversation(conversationId)).map((task) => task.status),
    ).toEqual(["cancelled", "queued"]);
  });
});
