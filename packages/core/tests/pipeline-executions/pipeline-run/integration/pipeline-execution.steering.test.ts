/**
 * Steering (decisions 19–21 of `docs/plans/conversations-never-end.md`): a
 * message to a step visit of a settled run reruns it in the steered Task's
 * conversation, cancelling its follow-ups, and the steer Task's first run
 * takes the message (with any a cancelled follow-up left) and restores the
 * conversation's latest session. A run that hasn't settled refuses it.
 */
import { beforeAll, describe, expect } from "bun:test";
import { asc, eq } from "drizzle-orm";
import type { ObjectStore } from "@/artifacts/object-store";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { conversationMessages, nodeVisits, tasks } from "@/lib/db/schema";
import { serialTest, unwrapAsync } from "tests/utils";
import {
  buildAgentStepDefinitionPayload,
  createPipelineFromDocument,
} from "tests/pipeline-definitions/pipeline-test-support";
import { createConversationHarness } from "./conversation-test-support";
import type { Claim } from "./pipeline-run-test-support";

const presigningStore: ObjectStore = {
  putObject: () => Promise.resolve({ sizeBytes: 0 }),
  getObject: () => Promise.resolve(null),
  getObjectStream: () => Promise.resolve(null),
  getPresignedGetUrl: (key: string) =>
    Promise.resolve(`https://store.test/get/${key}`),
  getPresignedPutUrl: (key: string) =>
    Promise.resolve(`https://store.test/put/${key}`),
  deleteObject: () => Promise.resolve(),
  headObject: () => Promise.resolve(null),
  deletePrefix: () => Promise.resolve({ deletedCount: 0 }),
  copyObject: () => Promise.resolve(null),
};

describe("pipeline execution steering: a steer continues the visit's conversation", () => {
  const h = createConversationHarness("pipeline-run-steering", {
    objectStore: presigningStore,
  });
  const { harness, headers } = h;

  beforeAll(async () => {
    await h.setUp();
  });

  const taskRowOf = async (taskId: UuidV7) => {
    const [row] = await getDb()
      .select()
      .from(tasks)
      .where(eq(tasks.id, taskId));
    if (!row) {
      throw new Error(`Expected Task ${taskId}`);
    }
    return row;
  };

  const tasksOf = async (conversationId: UuidV7) =>
    await getDb()
      .select()
      .from(tasks)
      .where(eq(tasks.conversationId, conversationId))
      .orderBy(asc(tasks.createdAt), asc(tasks.id));

  const messagesOf = async (conversationId: UuidV7) =>
    await getDb()
      .select()
      .from(conversationMessages)
      .where(eq(conversationMessages.conversationId, conversationId))
      .orderBy(
        asc(conversationMessages.createdAt),
        asc(conversationMessages.id),
      );

  const workerContext = async (claimed: Claim) =>
    await unwrapAsync(
      harness.apiClient.api["task-runs"]({ taskRunId: claimed.taskId })[
        "worker-context"
      ].post({ claimToken: claimed.claimToken }, { headers: headers() }),
    );

  const yieldWithSession = async (claimed: Claim) => {
    const upload = await unwrapAsync(
      harness.apiClient.api["task-runs"]({ taskRunId: claimed.taskId })[
        "session-upload-url"
      ].post(
        { claimToken: claimed.claimToken, sizeBytes: 128 },
        { headers: headers() },
      ),
    );
    await unwrapAsync(
      harness.apiClient.api["task-runs"]({
        taskRunId: claimed.taskId,
      }).yields.post(
        {
          claimToken: claimed.claimToken,
          message: "Should the fix target v1 or v2?",
          workBranch: "scarn/evaluate-1",
          createdFromBranch: "main",
          sessionObjectKey: upload.objectKey,
          sessionRestored: null,
        },
        { headers: headers() },
      ),
    );
    return upload.objectKey;
  };

  const steer = (
    executionId: UuidV7,
    visitId: UuidV7,
    body: string,
    quoteText?: string,
  ) =>
    harness
      .visitRoutes(executionId, visitId)
      .messages.post(quoteText ? { body, quoteText } : { body }, {
        headers: headers(),
      });

  const visitTaskId = async (executionId: UuidV7) => {
    const taskId = harness.visitOf(
      await harness.getRun(executionId),
      "evaluate",
    ).tasks[0]?.taskId;
    if (!taskId) {
      throw new Error("Expected the visit's Task");
    }
    return parseUuidV7((await harness.getTaskRun(taskId)).taskId);
  };

  const startRun = async () => {
    const started = await harness.startRun(
      h.documentFor(harness.requireSetup().stepKey),
    );
    return {
      executionId: started.executionId,
      workItemId: parseUuidV7(started.workItemId),
    };
  };

  /** Replies to the handed-over step; returns the turn it starts, with the reply delivered. */
  const startTurnTwo = async (conversationId: UuidV7, workItemId: UuidV7) => {
    await unwrapAsync(h.reply(conversationId, "Target v2."));
    const turnTwo = await harness.claimOne(workItemId);
    await workerContext(turnTwo);
    return turnTwo;
  };

  serialTest(
    "steering a running turn is refused and leaves the turn running",
    async () => {
      const { executionId, workItemId } = await startRun();
      await yieldWithSession(await harness.claimOne(workItemId));
      const visit = harness.visitOf(
        await harness.getRun(executionId),
        "evaluate",
      );
      const conversationId = parseUuidV7(visit.conversationId ?? "");
      const turnTwo = await startTurnTwo(conversationId, workItemId);
      const runBefore = await harness.getRun(executionId);
      const tasksBefore = await tasksOf(conversationId);
      const messagesBefore = await messagesOf(conversationId);

      const refused = await steer(
        executionId,
        visit.id,
        "Use the new client instead.",
      );

      expect(refused.status).toBe(422);
      expect(refused.error?.value).toMatchObject({
        code: "PIPELINE_RUN_NOT_SETTLED",
      });
      expect((await harness.getTaskRun(turnTwo.taskId)).status).toBe("running");
      expect(await harness.getRun(executionId)).toEqual(runBefore);
      expect(await tasksOf(conversationId)).toEqual(tasksBefore);
      expect(await messagesOf(conversationId)).toEqual(messagesBefore);
      await harness.complete(turnTwo, "succeeded");
      expect((await harness.getRun(executionId)).runStatus).toBe("succeeded");
    },
    30_000,
  );

  serialTest(
    "steering a finished step: the steer Task's first run restores the session and gets the message",
    async () => {
      const { executionId, workItemId } = await startRun();
      const first = await harness.claimOne(workItemId);
      const sessionKey = await yieldWithSession(first);
      const steeredTaskId = await visitTaskId(executionId);
      const visit = harness.visitOf(
        await harness.getRun(executionId),
        "evaluate",
      );
      const conversationId = parseUuidV7(visit.conversationId ?? "");
      const turnTwo = await startTurnTwo(conversationId, workItemId);
      await harness.complete(turnTwo, "succeeded");
      expect((await harness.getRun(executionId)).runStatus).toBe("succeeded");

      const sent = await steer(
        executionId,
        visit.id,
        "Use the new client instead.",
        "v2",
      );

      expect(sent.error).toBeNull();
      expect(sent.data?.message).toMatchObject({
        authorKind: "person",
        kind: "steer",
        quoteText: "v2",
        body: "Use the new client instead.",
      });
      expect((await harness.getTaskRun(turnTwo.taskId)).status).toBe(
        "succeeded",
      );
      const [steered, steerTask] = await tasksOf(conversationId);
      expect(steered).toMatchObject({ id: steeredTaskId, status: "succeeded" });
      expect(steerTask).toMatchObject({
        previousTaskId: steeredTaskId,
        status: "queued",
      });
      const author = sent.data?.message.authorName;
      const steerRun = await harness.claimOne(workItemId);
      const context = await workerContext(steerRun);
      expect(context.restoreSession).toEqual({
        downloadUrl: `https://store.test/get/${sessionKey}`,
        message: `Reply from ${String(author)}: Target v2.\n\nSteering from ${String(author)}, about this part of your work:\n> v2\nUse the new client instead.`,
      });
      const steerMessage = (await messagesOf(conversationId)).at(-1);
      expect(steerMessage).toMatchObject({
        kind: "steer",
        quoteText: "v2",
        deliveredToTaskRunId: steerRun.taskId,
      });
    },
    30_000,
  );

  serialTest(
    "steering while a follow-up waits cancels it and its messages go to the steer Task with the steer's",
    async () => {
      const { executionId, workItemId } = await startRun();
      await h.yieldTask(await harness.claimOne(workItemId), "v1 or v2?");
      const visit = harness.visitOf(
        await harness.getRun(executionId),
        "evaluate",
      );
      const conversationId = parseUuidV7(visit.conversationId ?? "");
      await unwrapAsync(h.reply(conversationId, "v2."));
      const turnTwo = await harness.claimOne(workItemId);
      await workerContext(turnTwo);
      await harness.complete(turnTwo, "succeeded");
      expect((await harness.getRun(executionId)).runStatus).toBe("succeeded");
      await unwrapAsync(h.reply(conversationId, "Why v2?"));
      const followUp = await harness.claimOne(workItemId);
      await workerContext(followUp);
      await unwrapAsync(h.reply(conversationId, "And the old flag?"));
      expect(
        (await tasksOf(conversationId)).map((task) => task.status),
      ).toEqual(["succeeded", "running", "waiting_for_turn"]);

      const sent = await steer(executionId, visit.id, "Drop v1 entirely.");

      expect(sent.error).toBeNull();
      const statuses = (await tasksOf(conversationId)).map(
        (task) => task.status,
      );
      expect(statuses).toEqual([
        "succeeded",
        "cancelled",
        "cancelled",
        "queued",
      ]);
      const steerRun = await harness.claimOne(workItemId);
      const context = JSON.stringify(await workerContext(steerRun));
      expect(context).toContain("And the old flag?");
      expect(context).toContain("Drop v1 entirely.");
      const delivered = (await messagesOf(conversationId))
        .filter((message) => message.deliveredToTaskRunId === steerRun.taskId)
        .map((message) => [message.kind, message.body]);
      expect(delivered).toEqual([
        ["reply", "And the old flag?"],
        ["steer", "Drop v1 entirely."],
      ]);
      expect((await harness.getRun(executionId)).runStatus).toBe("active");
    },
    30_000,
  );

  serialTest(
    "steering a step that never handed over opens its conversation",
    async () => {
      const { executionId, workItemId } = await startRun();
      const first = await harness.claimOne(workItemId);
      await harness.complete(first, "succeeded");
      const steeredTaskId = await visitTaskId(executionId);
      const settled = await harness.getRun(executionId);
      expect(settled.runStatus).toBe("succeeded");
      const visit = harness.visitOf(settled, "evaluate");
      expect(visit.conversationId).toBeNull();

      const sent = await steer(executionId, visit.id, "Cover the edge case.");

      expect(sent.error).toBeNull();
      expect((await harness.getTaskRun(first.taskId)).status).toBe("succeeded");
      const steered = await taskRowOf(steeredTaskId);
      expect(steered.conversationId).not.toBeNull();
      const conversationId = parseUuidV7(steered.conversationId ?? "");
      expect((await tasksOf(conversationId)).map((task) => task.id)).toEqual([
        steeredTaskId,
        await visitTaskId(executionId),
      ]);
      const context = await workerContext(await harness.claimOne(workItemId));
      expect(context.restoreSession).toBeNull();
      expect(JSON.stringify(context)).toContain("Cover the edge case.");
    },
    30_000,
  );

  serialTest(
    "a rerun without a message starts fresh, with no conversation",
    async () => {
      const { executionId, workItemId } = await startRun();
      await yieldWithSession(await harness.claimOne(workItemId));
      const visit = harness.visitOf(
        await harness.getRun(executionId),
        "evaluate",
      );
      const conversationId = parseUuidV7(visit.conversationId ?? "");
      const turnTwo = await startTurnTwo(conversationId, workItemId);
      await harness.complete(turnTwo, "succeeded");
      expect((await harness.getRun(executionId)).runStatus).toBe("succeeded");

      const rerun = await harness
        .visitRoutes(executionId, visit.id)
        .rerun.post(undefined, { headers: headers() });

      expect(rerun.error).toBeNull();
      const rerunTask = await taskRowOf(await visitTaskId(executionId));
      expect(rerunTask.conversationId).toBeNull();
      const context = await workerContext(await harness.claimOne(workItemId));
      expect(context.restoreSession).toBeNull();
    },
    30_000,
  );

  serialTest(
    "steering an ended Task whose group has filled is refused with a 409 and supersedes nothing",
    async () => {
      const { projectId } = harness.requireSetup();
      const step = await unwrapAsync(
        harness.apiClient.api["step-definitions"].post(
          {
            ...buildAgentStepDefinitionPayload(projectId),
            concurrency: { max: 1, waiting: 0 },
          },
          { headers: headers() },
        ),
      );
      const definition = await createPipelineFromDocument(
        harness.apiClient,
        headers(),
        projectId,
        h.documentFor(step.key),
      );
      const started = await harness.startRun(h.documentFor(step.key));
      const workItemId = parseUuidV7(started.workItemId);
      await harness.complete(await harness.claimOne(workItemId), "succeeded");
      const before = await harness.getRun(started.executionId);
      const visit = harness.visitOf(before, "evaluate");
      const steeredTaskId = await visitTaskId(started.executionId);
      const holder = await unwrapAsync(
        harness.apiClient.api["pipeline-executions"].post(
          {
            projectId,
            workItemId,
            pipelineDefinitionId: parseUuidV7(definition.id),
          },
          { headers: headers() },
        ),
      );
      expect(holder.id).not.toBe(started.executionId);

      const refused = await steer(started.executionId, visit.id, "Redo it.");

      expect(refused.status).toBe(409);
      const value = refused.error?.value as unknown as {
        code: string;
        meta: { holders: { state: string }[] };
      };
      expect(value.code).toBe("Scarn.ConcurrencyGroupFull");
      expect(value.meta.holders.map((each) => each.state)).toEqual(["running"]);
      const after = await harness.getRun(started.executionId);
      expect(after.visits.map((each) => each.status)).toEqual(
        before.visits.map((each) => each.status),
      );
      expect((await taskRowOf(steeredTaskId)).conversationId).toBeNull();
      const visitRows = await getDb()
        .select({ id: nodeVisits.id })
        .from(nodeVisits)
        .where(eq(nodeVisits.pipelineRunId, started.executionId));
      expect(visitRows).toHaveLength(before.visits.length);
    },
    30_000,
  );
});
