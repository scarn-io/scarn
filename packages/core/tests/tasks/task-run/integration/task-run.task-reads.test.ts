import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { InMemoryObjectStore } from "@/artifacts/infra/in-memory-object-store";
import {
  createUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@/common/contracts/uuid-v7";
import type { UsageMeterRepo } from "@/billing/usage-meter/application/usage-meter-repo";
import { UsageMeter } from "@/billing/usage-meter/domain/usage-meter-entity";
import { getDb } from "@/lib/db";
import { taskRuns } from "@/lib/db/schema";
import { ResourceOwnershipError } from "@/lib/errors";
import { readTaskRunTask } from "@/tasks/task-run/application/read-task-run-task";
import { readTaskRunTaskLog } from "@/tasks/task-run/application/read-task-run-task-log";
import { createRepoConversationHarness } from "tests/conversations/conversation/repo-conversation-test-support";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import { fixedTimeProvider, serialTest, unwrapAsync } from "tests/utils";

const NOW = new Date("2026-01-01T12:00:00.000Z");
const FINDINGS = { summary: "Checkout calls the payment service." };

/** A usage-meter repo whose meter is at the free plan's read cap. */
const overReadCap = (): UsageMeterRepo =>
  ({
    loadOrStart: (orgId: UuidV7) =>
      Promise.resolve(
        UsageMeter.rehydrate({
          orgId,
          period: "2026-01",
          planId: "free",
          writes: 0,
          reads: 3000,
          storageBytes: 0,
          signalTokens: 0,
        }),
      ),
  }) as unknown as UsageMeterRepo;

/**
 * The reads a run's `scarn-get-task` and `scarn-get-task-transcript` make
 * (`POST /task-runs/:id/task-reads` and `/task-log-reads`), authorized by the
 * run's claim token and its claimer's `executions:read`.
 */
describe("task run Task reads", () => {
  const chats = createRepoConversationHarness({
    objectStore: new InMemoryObjectStore(),
  });
  const { h } = chats;

  const routes = (taskRunId: string) =>
    h.apiClient.api["task-runs"]({ taskRunId });

  /** A pipeline step's Task whose one run logged a line and succeeded. */
  const finishedStep = async () => {
    const workItemId = await h.seedItem();
    const { taskId, taskRunId } = await h.startTask(workItemId);
    const claimToken = await h.claim(workItemId, taskRunId);
    await unwrapAsync(
      routes(taskRunId).logs.post(
        {
          claimToken,
          lines: [
            {
              seq: 1,
              stream: "conversation",
              ts: NOW.toISOString(),
              content: JSON.stringify({
                kind: "session-error",
                message: "looked around",
              }),
              level: "info",
            },
          ],
        },
        { headers: h.requireSetup().headers },
      ),
    );
    await h.completeRun(taskRunId, claimToken, {
      status: "succeeded",
      resultJson: FINDINGS,
    });
    return { workItemId, taskId, taskRunId };
  };

  /** A Chat with its first run claimed. */
  const runningChat = async () => {
    const chat = await chats.create("What did that step find?");
    return { ...chat, claimToken: await chats.claim(chat.taskRunId) };
  };

  const readDeps = () => ({
    taskRunRepo: h.appContext.taskRunRepo,
    taskRepo: h.appContext.taskRepo,
    timeProvider: h.appContext.timeProvider,
    createUserAuthorizationService: h.appContext.createUserAuthorizationService,
    conversationRepo: h.appContext.conversationRepo,
    usernameReader: h.appContext.usernameReader,
  });

  const logDeps = () => ({
    ...readDeps(),
    logFeedStore: h.appContext.logFeedStore,
    objectStore: h.appContext.objectStore,
    orgRepo: h.appContext.orgRepo,
    usageMeterRepo: h.appContext.usageMeterRepo,
  });

  serialTest(
    "a Chat reads a step's Task in its project and the run's archived log",
    async () => {
      const { headers } = h.requireSetup();
      const step = await finishedStep();
      const chat = await runningChat();

      const task = await unwrapAsync(
        routes(chat.taskRunId)["task-reads"].post(
          { claimToken: chat.claimToken, taskId: step.taskId },
          { headers },
        ),
      );
      expect(task).toMatchObject({
        id: step.taskId,
        name: "hand over",
        status: "succeeded",
        previousTaskId: null,
        workItemId: step.workItemId,
        pendingMessages: [],
      });
      expect(task.runs).toHaveLength(1);
      expect(task.runs[0]).toMatchObject({
        id: step.taskRunId,
        turn: 1,
        attempt: 1,
        status: "succeeded",
        resultJson: FINDINGS,
        error: null,
        messages: [],
      });

      const log = await unwrapAsync(
        routes(chat.taskRunId)["task-log-reads"].post(
          {
            claimToken: chat.claimToken,
            taskId: step.taskId,
            turn: 1,
            attempt: 1,
          },
          { headers },
        ),
      );
      expect(log).toMatchObject({
        kind: "lines",
        taskRunId: step.taskRunId,
        turn: 1,
        attempt: 1,
        status: "succeeded",
        source: "archive",
      });
      expect(
        log.kind === "lines" ? log.lines.map((l) => l.stream) : [],
      ).toEqual(["conversation"]);
    },
  );

  serialTest(
    "a Chat reads another Chat's turns with their messages and safe errors",
    async () => {
      const answered = await chats.create("How does checkout work?");
      await chats.answer(answered.taskRunId, "Through the payment service.");
      const failed = await chats.create("Why did it break?");
      await chats.fail(failed.taskRunId);
      const chat = await runningChat();

      const read = (taskId: string) =>
        unwrapAsync(
          routes(chat.taskRunId)["task-reads"].post(
            { claimToken: chat.claimToken, taskId: parseUuidV7(taskId) },
            { headers: h.requireSetup().headers },
          ),
        );

      const answeredTask = await read(answered.taskId);
      expect(answeredTask.workItemId).toBeNull();
      expect(answeredTask.status).toBe("succeeded");
      expect(
        answeredTask.runs[0]?.messages.map((m) => [m.authorKind, m.body]),
      ).toEqual([
        ["person", "How does checkout work?"],
        ["agent", "Through the payment service."],
      ]);

      const failedTask = await read(failed.taskId);
      expect(failedTask.status).toBe("failed");
      expect(failedTask.runs[0]?.error).toEqual({
        code: "Scarn.StepFailed",
        message: "The turn failed",
      });
      expect(failedTask.pendingMessages.map((m) => m.body)).toEqual([
        "Why did it break?",
      ]);
    },
  );

  /** A pipeline step's Task with its run claimed. */
  const runningStep = async () => {
    const workItemId = await h.seedItem();
    const { taskRunId } = await h.startTask(workItemId);
    return { taskRunId, claimToken: await h.claim(workItemId, taskRunId) };
  };

  serialTest(
    "a pipeline step's run reads another Task in its project",
    async () => {
      const { headers } = h.requireSetup();
      const step = await finishedStep();
      const running = await runningStep();

      const task = await unwrapAsync(
        routes(running.taskRunId)["task-reads"].post(
          { claimToken: running.claimToken, taskId: step.taskId },
          { headers },
        ),
      );
      expect(task).toMatchObject({ id: step.taskId, status: "succeeded" });

      const log = await unwrapAsync(
        routes(running.taskRunId)["task-log-reads"].post(
          {
            claimToken: running.claimToken,
            taskId: step.taskId,
            turn: 1,
            attempt: 1,
          },
          { headers },
        ),
      );
      expect(log).toMatchObject({ kind: "lines", taskRunId: step.taskRunId });
    },
  );

  serialTest(
    "a run whose claimer lacks executions:read is refused",
    async () => {
      const { headers } = h.requireSetup();
      const step = await finishedStep();
      const running = await runningStep();
      const outsider = await createTestUserAndSession({
        email: `task-reads-outsider-${crypto.randomUUID()}@example.com`,
      });
      await getDb()
        .update(taskRuns)
        .set({ claimedByUserId: parseUuidV7(outsider.userId) })
        .where(eq(taskRuns.id, running.taskRunId));

      const refused = await routes(running.taskRunId)["task-reads"].post(
        { claimToken: running.claimToken, taskId: step.taskId },
        { headers },
      );
      expect(refused.error?.status).toBe(403);
      expect((refused.error?.value as { code?: string }).code).toBe(
        "PROJECT_FORBIDDEN",
      );

      const refusedLog = await routes(running.taskRunId)["task-log-reads"].post(
        {
          claimToken: running.claimToken,
          taskId: step.taskId,
          turn: 1,
          attempt: 1,
        },
        { headers },
      );
      expect(refusedLog.error?.status).toBe(403);
    },
  );

  serialTest(
    "a Task in another project reads as not found, as does an unknown one",
    async () => {
      const { headers } = h.requireSetup();
      const other = await unwrapAsync(
        h.apiClient.api.projects.post(
          {
            name: "Other project",
            description: "Not the Chat's project",
            gitUrl: "https://github.com/example/other-project.git",
          },
          { headers },
        ),
      );
      const elsewhere = await chats.create(
        "Elsewhere?",
        undefined,
        parseUuidV7(other.id),
      );
      const chat = await runningChat();
      const step = await runningStep();

      for (const reader of [chat, step]) {
        for (const taskId of [elsewhere.taskId, createUuidV7()]) {
          const missing = await routes(reader.taskRunId)["task-reads"].post(
            { claimToken: reader.claimToken, taskId: parseUuidV7(taskId) },
            { headers },
          );
          expect(missing.error?.status).toBe(404);
        }
      }

      const missingLog = await routes(chat.taskRunId)["task-log-reads"].post(
        {
          claimToken: chat.claimToken,
          taskId: parseUuidV7(elsewhere.taskId),
          turn: 1,
          attempt: 1,
        },
        { headers },
      );
      expect(missingLog.error?.status).toBe(404);
    },
  );

  serialTest("an expired or wrong claim is refused", async () => {
    const step = await finishedStep();
    const chat = await runningChat();

    const wrong = await routes(chat.taskRunId)["task-reads"].post(
      { claimToken: "not-the-claim", taskId: step.taskId },
      { headers: h.requireSetup().headers },
    );
    expect(wrong.error?.status).toBe(409);

    const later = fixedTimeProvider(new Date(NOW.getTime() + 60 * 60_000));
    let expired: unknown = null;
    try {
      await readTaskRunTask(
        chat.taskRunId,
        { claimToken: chat.claimToken, taskId: step.taskId },
        { ...readDeps(), timeProvider: later },
      );
    } catch (error) {
      expired = error;
    }
    expect(expired).toBeInstanceOf(ResourceOwnershipError);
  });

  serialTest(
    "an archive read over the org's quota comes back as unavailable",
    async () => {
      const step = await finishedStep();
      const chat = await runningChat();

      const log = await readTaskRunTaskLog(
        chat.taskRunId,
        {
          claimToken: chat.claimToken,
          taskId: step.taskId,
          turn: 1,
          attempt: 1,
        },
        { ...logDeps(), usageMeterRepo: overReadCap() },
      );
      expect(log.ok && log.value).toMatchObject({
        kind: "unavailable",
        turn: 1,
        attempt: 1,
        status: "succeeded",
        unavailable: { code: "USAGE_LIMIT_EXCEEDED_READ" },
      });
    },
  );

  serialTest(
    "a finished run with no archive comes back as unavailable",
    async () => {
      const step = await finishedStep();
      const chat = await runningChat();

      const log = await readTaskRunTaskLog(
        chat.taskRunId,
        {
          claimToken: chat.claimToken,
          taskId: step.taskId,
          turn: 1,
          attempt: 1,
        },
        { ...logDeps(), objectStore: null },
      );
      expect(log.ok && log.value).toMatchObject({
        kind: "unavailable",
        unavailable: { code: "TASK_LOG_ARCHIVE_UNAVAILABLE" },
      });

      const missingRun = await readTaskRunTaskLog(
        chat.taskRunId,
        {
          claimToken: chat.claimToken,
          taskId: step.taskId,
          turn: 1,
          attempt: 2,
        },
        logDeps(),
      );
      expect(missingRun.ok).toBe(false);
    },
  );
});
