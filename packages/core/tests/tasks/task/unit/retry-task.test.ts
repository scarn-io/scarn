import { describe, expect, test, vi } from "bun:test";
import { fixedTimeProvider } from "tests/utils";
import type { DbExecutor } from "@/lib/db/db-executor";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { ConversationEntity } from "@/conversations/conversation/domain/conversation-entity";
import {
  retryTask,
  type RetryTaskDeps,
} from "@/tasks/task/application/retry-task";
import { ConcurrencyGroupFullError } from "@/tasks/task/application/task-group";
import type { TaskRepo } from "@/tasks/task/application/task-repo";
import { TaskEntity } from "@/tasks/task/domain/task-entity";
import { TaskRunEntity } from "@/tasks/task-run/domain/task-run-entity";
import { buildTask, LATER, NOW, tx } from "./on-run-ended-fixtures";
import { recordingWorkNotifier } from "tests/tasks/task-run/recording-work-notifier";

const failedRun = (task: TaskEntity): TaskRunEntity =>
  task.startRun({ status: "failed", baseBranch: "main", now: NOW });

const setup = (
  original = buildTask("failed"),
  noRuns = false,
  firstRun = failedRun,
) => {
  let task = original;
  const runs: TaskRunEntity[] = noRuns ? [] : [firstRun(task)];
  const latestId = runs.at(-1)?.id ?? null;
  const lock = vi.fn(() => Promise.resolve(task));
  const save = vi.fn((next: TaskEntity) => {
    task = next;
    return Promise.resolve(next);
  });
  const create = vi.fn((run: TaskRunEntity) => {
    runs.push(run);
    return Promise.resolve(run);
  });
  const runSave = vi.fn((run: TaskRunEntity) => {
    runs.splice(
      runs.findIndex((each) => each.id === run.id),
      1,
      run,
    );
    return Promise.resolve(run);
  });
  const requireProjectPermission = vi.fn<
    RetryTaskDeps["userAuthz"]["requireProjectPermission"]
  >(() =>
    Promise.resolve({
      orgId: createUuidV7(),
      membership: null,
      isPublicNonMemberGrant: false,
    }),
  );
  const findForTask = vi.fn<RetryTaskDeps["taskPipelineRun"]["findForTask"]>(
    () => Promise.resolve(null),
  );
  const reacquire = vi.fn<RetryTaskDeps["taskGroup"]["reacquire"]>(() =>
    Promise.resolve(),
  );
  const idle = ConversationEntity.start({
    id: original.conversationId ?? createUuidV7(),
    projectId: task.projectId,
    workItemId: task.workItemId,
    now: NOW,
  });
  const conversationLock = vi.fn<RetryTaskDeps["conversationRepo"]["lock"]>(
    () => Promise.resolve(idle),
  );
  const conversationSave = vi.fn((conversation: ConversationEntity) =>
    Promise.resolve(conversation),
  );
  const listIdsWithOpenBlockers = vi.fn(() =>
    Promise.resolve<ReturnType<typeof createUuidV7>[]>([]),
  );
  const { workNotifier, enqueued } = recordingWorkNotifier();
  const deps: RetryTaskDeps = {
    taskRepo: { lock, save } as unknown as TaskRepo,
    taskRunRepo: {
      listByTaskId: () => Promise.resolve([...runs]),
      create,
      save: runSave,
    },
    userAuthz: {
      actorId: createUuidV7(),
      hasProjectPermission: () => Promise.resolve(false),
      requireProjectPermission,
      requireProjectMember: () =>
        Promise.reject(new Error("requireProjectMember is not used here")),
      requirePermissionOnProject: () => {
        throw new Error("requirePermissionOnProject is not used here");
      },
    },
    conversationRepo: {
      lock: conversationLock,
      save: conversationSave,
    },
    taskPipelineRun: { findForTask },
    taskGroup: { reacquire },
    workItemBlockRepo: { listIdsWithOpenBlockers },
    timeProvider: fixedTimeProvider(LATER),
    workNotifier,
    dbExecutor: {
      transaction: (work: (executor: DbExecutor) => Promise<unknown>) =>
        work(tx),
    } as DbExecutor,
  };
  return {
    projectId: original.projectId,
    enqueued,
    deps,
    input: { taskId: original.id, expectedLatestRunId: latestId },
    lock,
    save,
    create,
    runSave,
    requireProjectPermission,
    findForTask,
    reacquire,
    conversationLock,
    conversationSave,
    listIdsWithOpenBlockers,
  };
};

const buildChat = () =>
  TaskEntity.create({
    projectId: createUuidV7(),
    workItemId: null,
    conversationId: createUuidV7(),
    kind: "agent",
    prompt: "Explain the checkout flow.",
    status: "cancelled",
    createdAt: NOW,
  });

const rejection = async <T>(work: Promise<T>): Promise<Error> => {
  try {
    await work;
  } catch (error) {
    if (error instanceof Error) {
      return error;
    }
    throw error;
  }
  throw new Error("Expected rejection");
};

describe("retryTask", () => {
  test.concurrent(
    "does not notify workers when retry persistence fails",
    async () => {
      const fixture = setup();
      fixture.create.mockRejectedValue(new Error("write failed"));
      expect(
        await rejection(retryTask(fixture.input, fixture.deps)),
      ).toMatchObject({ message: "write failed" });
      expect(fixture.enqueued).toEqual([]);
    },
  );

  test.concurrent(
    "requires executions:write and creates one retry in the transaction",
    async () => {
      const fixture = setup();
      const result = await retryTask(fixture.input, fixture.deps);
      expect(result.ok).toBe(true);
      expect(fixture.requireProjectPermission).toHaveBeenCalledWith({
        projectId: fixture.create.mock.calls[0]?.[0].projectId,
        permission: "executions:write",
        dbExecutor: tx,
      });
      expect(fixture.lock).toHaveBeenCalledWith(fixture.input.taskId, tx);
      expect(fixture.reacquire).toHaveBeenCalledTimes(1);
      expect(fixture.create.mock.calls[0]?.[0]).toMatchObject({
        taskId: fixture.input.taskId,
        turn: 1,
        attempt: 2,
        baseBranch: "main",
      });
      expect(fixture.listIdsWithOpenBlockers).not.toHaveBeenCalled();
      expect(fixture.save.mock.calls[0]?.[0].status).toBe("queued");
      expect(fixture.enqueued).toEqual([fixture.projectId]);
    },
  );

  test.concurrent.each([
    ["abandoned", { leaseExpiresAt: NOW }, "TASK_ABANDONED"],
    ["timeout", { executionDeadlineAt: NOW }, "TASK_TIMED_OUT"],
  ] as const)(
    "stores a run that lapsed (%s) before queueing the next attempt",
    async (status, clocks, code) => {
      const lapsed = (task: TaskEntity) =>
        TaskRunEntity.rehydrate({
          ...task.startRun({ status: "queued", now: NOW }).toJSON(),
          status: "running",
          startedAt: NOW,
          evaluatedAt: LATER,
          ...clocks,
        });
      const fixture = setup(buildTask("running"), false, lapsed);
      await retryTask(fixture.input, fixture.deps);
      const stored = fixture.runSave.mock.calls[0]?.[0];
      expect(stored?.persistedStatus).toBe(status);
      expect(stored?.errorJson).toMatchObject({ code });
      expect(stored?.completedAt).toEqual(LATER);
      expect(fixture.runSave.mock.invocationCallOrder[0]).toBeLessThan(
        fixture.create.mock.invocationCallOrder[0] ?? 0,
      );
      expect(fixture.create.mock.calls[0]?.[0]).toMatchObject({
        turn: 1,
        attempt: 2,
      });
    },
  );

  test.concurrent("leaves a run stored as failed alone", async () => {
    const fixture = setup();
    await retryTask(fixture.input, fixture.deps);
    expect(fixture.runSave).not.toHaveBeenCalled();
  });

  test.concurrent(
    "rejects pipeline ownership with a stable rerun-directed error",
    async () => {
      const fixture = setup();
      fixture.findForTask.mockResolvedValue({
        pipelineRunId: createUuidV7(),
        startedByUserId: null,
      });
      const error = await rejection(retryTask(fixture.input, fixture.deps));
      expect(error).toMatchObject({ code: "TASK_RETRY_PIPELINE_OWNED" });
      expect(error.message).toContain("rerun");
      expect(fixture.reacquire).not.toHaveBeenCalled();
      expect(fixture.save).not.toHaveBeenCalled();
      expect(fixture.create).not.toHaveBeenCalled();
      expect(fixture.enqueued).toEqual([]);
    },
  );

  test.concurrent(
    "a full group returns the existing error without creating or deferring a run",
    async () => {
      const fixture = setup();
      const full = new ConcurrencyGroupFullError(
        { kind: "step", name: "fix", scope: "" },
        [createUuidV7()],
      );
      fixture.reacquire.mockRejectedValue(full);
      expect(await rejection(retryTask(fixture.input, fixture.deps))).toBe(
        full,
      );
      expect(fixture.save).not.toHaveBeenCalled();
      expect(fixture.create).not.toHaveBeenCalled();
      expect(fixture.enqueued).toEqual([]);
    },
  );

  test.concurrent(
    "a repeated request is stale and cannot create another run",
    async () => {
      const fixture = setup();
      await retryTask(fixture.input, fixture.deps);
      expect(
        await rejection(retryTask(fixture.input, fixture.deps)),
      ).toMatchObject({ code: "TASK_RETRY_STALE_RUN" });
      expect(fixture.create).toHaveBeenCalledTimes(1);
      expect(fixture.enqueued).toHaveLength(1);
    },
  );

  test.concurrent("denied permission cannot change the Task", async () => {
    const fixture = setup();
    fixture.requireProjectPermission.mockRejectedValue(new Error("forbidden"));
    expect(
      (await rejection(retryTask(fixture.input, fixture.deps))).message,
    ).toBe("forbidden");
    expect(fixture.findForTask).not.toHaveBeenCalled();
    expect(fixture.create).not.toHaveBeenCalled();
    expect(fixture.save).not.toHaveBeenCalled();
  });

  test.concurrent("gives the old conversation's agent the floor", async () => {
    const task = buildTask("failed").withConversation(createUuidV7(), NOW);
    const fixture = setup(task);
    await retryTask(fixture.input, fixture.deps);
    expect(fixture.conversationSave).toHaveBeenCalledWith(
      expect.objectContaining({
        id: task.conversationId,
        status: "working",
      }),
      tx,
    );
  });

  test.concurrent(
    "cancelled without runs stays blocked, returning a null run ID",
    async () => {
      const fixture = setup(buildTask("cancelled"), true);
      fixture.listIdsWithOpenBlockers.mockResolvedValue([createUuidV7()]);
      const result = await retryTask(fixture.input, fixture.deps);
      expect(result).toMatchObject({
        ok: true,
        value: { taskId: fixture.input.taskId, taskRunId: null },
      });
      expect(fixture.save.mock.calls[0]?.[0].status).toBe("waiting_for_work");
      expect(fixture.reacquire).toHaveBeenCalledTimes(1);
      expect(fixture.create).not.toHaveBeenCalled();
      expect(fixture.enqueued).toEqual([]);
    },
  );

  test.concurrent(
    "a scheduled Task (no work item) without runs skips blockers and queues a run",
    async () => {
      const fixture = setup(
        TaskEntity.create({
          projectId: createUuidV7(),
          workItemId: null,
          conversationId: null,
          startedByScheduleId: createUuidV7(),
          kind: "agent",
          prompt: "Explain the checkout flow.",
          status: "cancelled",
          createdAt: NOW,
        }),
        true,
      );
      fixture.listIdsWithOpenBlockers.mockResolvedValue([createUuidV7()]);
      const result = await retryTask(fixture.input, fixture.deps);
      expect(result.ok).toBe(true);
      expect(fixture.listIdsWithOpenBlockers).not.toHaveBeenCalled();
      expect(fixture.save.mock.calls[0]?.[0].status).toBe("queued");
      expect(fixture.create).toHaveBeenCalledTimes(1);
    },
  );

  test.concurrent("a cancelled chat's Task is retried", async () => {
    const fixture = setup(buildChat(), true);
    const result = await retryTask(fixture.input, fixture.deps);
    expect(result.ok).toBe(true);
    expect(fixture.save.mock.calls[0]?.[0].status).toBe("queued");
    expect(fixture.create).toHaveBeenCalledTimes(1);
  });

  test.concurrent(
    "a succeeded Task is refused with TASK_NOT_RETRYABLE",
    async () => {
      const fixture = setup(buildTask("succeeded"));
      expect(
        await rejection(retryTask(fixture.input, fixture.deps)),
      ).toMatchObject({ code: "TASK_NOT_RETRYABLE" });
      expect(fixture.create).not.toHaveBeenCalled();
      expect(fixture.save).not.toHaveBeenCalled();
    },
  );
});
