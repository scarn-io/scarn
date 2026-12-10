/**
 * `sendMessage` rule 3 (decision 16 of `docs/plans/conversations-never-end.md`):
 * a message after a Task ended starts a follow-up with that Task's config,
 * which never submits findings or advances a pipeline, and never takes turns.
 */
import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { projects, taskRuns, tasks } from "@/lib/db/schema";
import { BUILT_IN_CHAT_CONFIG } from "@/conversations/chat-config/domain/chat-config";
import { serialTest, unwrapAsync } from "tests/utils";
import { createHandOverHarness } from "tests/tasks/task/integration/hand-over-test-support";
import { membershipsOf } from "tests/tasks/task/integration/concurrency-group-test-support";
import { tasksOfConversation } from "../conversation-tasks-test-support";
import {
  createRepoConversationHarness,
  PresigningObjectStore,
} from "../repo-conversation-test-support";

const followUpOf = async (conversationId: UuidV7) => {
  const followUp = (await tasksOfConversation(conversationId)).at(-1);
  const run = followUp
    ? (
        await getDb()
          .select()
          .from(taskRuns)
          .where(eq(taskRuns.taskId, followUp.id))
      )[0]
    : undefined;
  if (!followUp || !run) {
    throw new Error("Expected a follow-up with a run");
  }
  return { followUp, run };
};

describe("sending a message: a chat's follow-up", () => {
  const objectStore = new PresigningObjectStore();
  const { h, create, answerWithSession, claim, reply } =
    createRepoConversationHarness({ objectStore });

  serialTest(
    "a default-mode chat's follow-up has its config, no group, and restores its session",
    async () => {
      const chat = await create();
      const conversationId = parseUuidV7(chat.conversationId);
      const { sessionObjectKey } = await answerWithSession(
        chat.taskRunId,
        "It goes through the cart service.",
      );
      const [ended] = await tasksOfConversation(conversationId);
      expect(ended?.status).toBe("succeeded");

      expect((await reply(conversationId, "Which file?")).status).toBe(200);

      const { followUp, run } = await followUpOf(conversationId);
      expect(followUp).toMatchObject({
        previousTaskId: chat.taskId,
        status: "queued",
        kind: ended?.kind,
        taskExecutionConfigId: ended?.taskExecutionConfigId,
        grants: ended?.grants,
        maxTurns: null,
      });
      expect(await membershipsOf(followUp.id)).toEqual([]);
      const context = await h.workerContext(run.id, await claim(run.id));
      expect(context.restoreSession?.downloadUrl).toBe(
        `https://store.test/get/${sessionObjectKey}`,
      );
      expect(JSON.stringify(context)).toContain("Which file?");
    },
  );

  serialTest(
    "a chat's follow-up copies its chat config, not the project's defaults",
    async () => {
      const chat = await create();
      const conversationId = parseUuidV7(chat.conversationId);
      await answerWithSession(chat.taskRunId, "Through the cart service.");
      const [ended] = await tasksOfConversation(conversationId);
      expect(ended?.chatConfigJson).toEqual(BUILT_IN_CHAT_CONFIG);
      await getDb()
        .update(projects)
        .set({ chatDefaultsJson: { instructions: "Answer in French." } })
        .where(eq(projects.id, h.requireSetup().projectId));

      try {
        expect((await reply(conversationId, "Which file?")).status).toBe(200);

        const { followUp } = await followUpOf(conversationId);
        expect(followUp.chatConfigJson).toEqual(BUILT_IN_CHAT_CONFIG);
      } finally {
        await getDb()
          .update(projects)
          .set({ chatDefaultsJson: null })
          .where(eq(projects.id, h.requireSetup().projectId));
      }
    },
  );
});

describe("sending a message: a step's follow-up", () => {
  const h = createHandOverHarness({
    grants: [{ resource: "workItem", action: "read", scope: "self" }],
  });

  const send = async (conversationId: UuidV7, body: string) =>
    await h
      .conversationRoutes(conversationId)
      .messages.post({ body }, { headers: h.requireSetup().headers });

  serialTest(
    "a findings step's follow-up can't submit findings, take turns or advance anything",
    async () => {
      const { workItemId, taskId, conversationId } =
        await h.handedOver("findings");
      expect((await send(conversationId, "v2.")).error).toBeNull();
      const [turnTwo] = await getDb()
        .select()
        .from(taskRuns)
        .where(eq(taskRuns.turn, 2))
        .innerJoin(tasks, eq(tasks.id, taskRuns.taskId))
        .then((rows) =>
          rows
            .filter((row) => row.tasks.id === taskId)
            .map((row) => row.task_runs),
        );
      if (!turnTwo) {
        throw new Error("Expected the Task's second turn");
      }
      await h.completeRun(turnTwo.id, await h.claim(workItemId, turnTwo.id), {
        status: "succeeded",
        resultJson: { ok: true },
      });

      expect((await send(conversationId, "Why v2?")).error).toBeNull();

      const { followUp, run } = await followUpOf(conversationId);
      expect(followUp).toMatchObject({
        status: "queued",
        resultSchemaJson: null,
        maxTurns: null,
        startedByAutomationId: null,
        startedByScheduleId: null,
      });
      const context = await h.workerContext(
        run.id,
        await h.claim(workItemId, run.id),
      );
      expect(context.task.resultSchemaJson).toBeNull();
      expect(context.task.turnsRemaining).toBeNull();
      expect(JSON.stringify(context)).not.toContain("scarn-finish-task");
      const [original] = await getDb()
        .select()
        .from(tasks)
        .where(eq(tasks.id, taskId));
      expect(original?.status).toBe("succeeded");
    },
  );

  serialTest(
    "a finished grilling's follow-up keeps its grants and can't finish",
    async () => {
      const grilling = await h.handedOver("conversation");
      const conversationId = parseUuidV7(grilling.conversationId);
      const [task] = await tasksOfConversation(conversationId);
      if (!task) {
        throw new Error("Expected the grilling's Task");
      }
      await unwrapAsync(
        h
          .taskRoutes(parseUuidV7(task.id))
          .finish.post(undefined, { headers: h.requireSetup().headers }),
      );
      expect((await tasksOfConversation(conversationId))[0]?.status).toBe(
        "succeeded",
      );

      expect((await send(conversationId, "One more?")).error).toBeNull();

      const { followUp, run } = await followUpOf(conversationId);
      expect(followUp.grants).toEqual(task.grants);
      expect(followUp.grants).not.toEqual([]);
      const context = await h.workerContext(
        run.id,
        await h.claim(grilling.workItemId, run.id),
      );
      expect(context.task.grants as unknown).toEqual(task.grants);
      expect(context.task.turnsRemaining).toBeNull();
      expect(JSON.stringify(context)).not.toContain("scarn-finish-task");
    },
  );
});
