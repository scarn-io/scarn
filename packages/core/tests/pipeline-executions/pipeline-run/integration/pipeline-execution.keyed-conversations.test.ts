import { beforeAll, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { conversations, tasks } from "@/lib/db/schema";
import { serialTest, unwrapAsync } from "tests/utils";
import { createKeyedConversationHarness } from "./keyed-conversation-test-support";

/**
 * Keyed conversations (Phase 2b of `docs/plans/slack-mention-pipelines.md`):
 * runs whose step names the same `conversation.key` share one conversation,
 * a step resumes its own step definition's saved session there, and a visit
 * entered while the conversation's turn is taken is held with no Task.
 */
describe("pipeline keyed conversations", () => {
  const keyed = createKeyedConversationHarness("pipeline-keyed-conversations");
  const {
    harness,
    headers,
    createStep,
    publishKeyed,
    start,
    tasksOfRun,
    onlyTaskOf,
    taskRunRoutes,
    startTask,
    succeedWithSession,
    messagesOf,
  } = keyed;

  beforeAll(async () => {
    await harness.setUp();
  });

  const answerVisitOf = async (runId: UuidV7) =>
    harness.visitOf(await harness.getRun(runId), "answer");

  serialTest(
    "two runs with one key share a conversation, and the second resumes the first's session",
    async () => {
      const step = await createStep();
      const pipeline = await publishKeyed(step.key);
      const thread = harness.uniqueKey("thread");

      const firstRun = await start(pipeline, thread);
      const first = await onlyTaskOf(firstRun);
      expect(first).toMatchObject({ status: "queued", previousTaskId: null });
      if (!first.conversationId) {
        throw new Error("Expected the keyed Task in a conversation");
      }
      const conversationId = parseUuidV7(first.conversationId);
      const [conversation] = await getDb()
        .select({ key: conversations.key })
        .from(conversations)
        .where(eq(conversations.id, conversationId));
      expect(conversation?.key).toBe(thread);
      expect((await answerVisitOf(firstRun)).conversationId).toBe(
        conversationId,
      );
      expect(await messagesOf(conversationId)).toEqual([
        {
          authorKind: "person",
          authorUserId: harness.requireSetup().userId,
          body: JSON.stringify({ thread }, null, 2),
        },
      ]);

      const { claimed: firstClaim } = await startTask(first.id);
      const sessionKey = await succeedWithSession(firstClaim);
      expect((await harness.getRun(firstRun)).runStatus).toBe("succeeded");

      const secondRun = await start(pipeline, thread);
      const second = await onlyTaskOf(secondRun);
      expect(second).toMatchObject({
        status: "queued",
        conversationId,
        previousTaskId: first.id,
      });
      const { context } = await startTask(second.id);
      expect(context.restoreSession?.downloadUrl).toBe(
        `https://store.test/get/${sessionKey}`,
      );
      expect(
        (await messagesOf(conversationId)).filter(
          (message) => message.authorKind === "person",
        ),
      ).toHaveLength(2);
    },
    30_000,
  );

  serialTest(
    "a different step in the same conversation starts fresh, with the conversation as its transcript",
    async () => {
      await keyed.drain();
      const thread = harness.uniqueKey("thread");
      const screen = await createStep();
      const answer = await createStep();
      const screenRun = await start(await publishKeyed(screen.key), thread);
      const screened = await onlyTaskOf(screenRun);
      await succeedWithSession((await startTask(screened.id)).claimed);

      const answerRun = await start(await publishKeyed(answer.key), thread);
      const answered = await onlyTaskOf(answerRun);
      expect(answered).toMatchObject({
        status: "queued",
        conversationId: screened.conversationId,
        previousTaskId: null,
      });
      const { context } = await startTask(answered.id);
      expect(context.restoreSession).toBeNull();
      expect(context.agentPrompt.promptText).toContain(
        "The conversation so far, oldest first:",
      );
    },
    30_000,
  );

  serialTest(
    "runs entering while the first holds the conversation are held, with no Task",
    async () => {
      await keyed.drain();
      const step = await createStep();
      const pipeline = await publishKeyed(step.key);
      const thread = harness.uniqueKey("thread");
      const firstRun = await start(pipeline, thread);
      const first = await onlyTaskOf(firstRun);

      const secondRun = await start(pipeline, thread);
      const thirdRun = await start(pipeline, thread);

      for (const runId of [secondRun, thirdRun]) {
        expect(await tasksOfRun(runId)).toEqual([]);
        const run = await harness.getRun(runId);
        expect(run.runStatus).toBe("active");
        expect(harness.visitOf(run, "answer")).toMatchObject({
          status: "active",
          conversationId: first.conversationId,
          tasks: [],
        });
      }
      expect(
        await messagesOf(parseUuidV7(first.conversationId ?? "")),
      ).toHaveLength(1);

      await harness.complete((await startTask(first.id)).claimed, "succeeded");
    },
    30_000,
  );

  serialTest(
    "a keyed Task waiting for a person keeps the conversation: the next run's visit is held",
    async () => {
      await keyed.drain();
      const step = await createStep();
      const pipeline = await publishKeyed(step.key);
      const thread = harness.uniqueKey("thread");
      const firstRun = await start(pipeline, thread);
      const first = await onlyTaskOf(firstRun);
      const { claimed } = await startTask(first.id);
      await unwrapAsync(
        taskRunRoutes(claimed).yields.post(
          {
            claimToken: claimed.claimToken,
            message: "Which region?",
            sessionObjectKey: null,
            sessionRestored: null,
          },
          { headers: headers() },
        ),
      );
      expect((await onlyTaskOf(firstRun)).status).toBe("waiting_for_person");

      const secondRun = await start(pipeline, thread);
      expect(await tasksOfRun(secondRun)).toEqual([]);
      expect(await answerVisitOf(secondRun)).toMatchObject({
        status: "active",
        conversationId: first.conversationId,
        tasks: [],
      });
    },
    30_000,
  );
});

describe("messages to a keyed conversation", () => {
  const keyed = createKeyedConversationHarness("pipeline-keyed-messages");
  const { harness, headers, createStep, publishKeyed, start, onlyTaskOf } =
    keyed;

  beforeAll(async () => {
    await harness.setUp();
  });

  serialTest(
    "a message that would start a follow-up is refused with CONVERSATION_OWNED_BY_RUN and stores nothing",
    async () => {
      await keyed.drain();
      const step = await createStep();
      const runId = await start(
        await publishKeyed(step.key),
        harness.uniqueKey("thread"),
      );
      const task = await onlyTaskOf(runId);
      const conversationId = parseUuidV7(task.conversationId ?? "");
      await keyed.succeedWithSession((await keyed.startTask(task.id)).claimed);
      expect((await harness.getRun(runId)).runStatus).toBe("succeeded");
      const messagesBefore = await keyed.messagesOf(conversationId);

      const refused = await harness.apiClient.api
        .conversations({ conversationId })
        .messages.post({ body: "And the other one?" }, { headers: headers() });

      expect(refused.status).toBe(409);
      expect((refused.error?.value as unknown as { code: string }).code).toBe(
        "CONVERSATION_OWNED_BY_RUN",
      );
      const conversationTasks = await getDb()
        .select({ id: tasks.id })
        .from(tasks)
        .where(eq(tasks.conversationId, conversationId));
      expect(conversationTasks.map((each) => each.id)).toEqual([task.id]);
      expect(await keyed.messagesOf(conversationId)).toEqual(messagesBefore);
    },
    30_000,
  );
});
