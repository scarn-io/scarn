import { describe, expect, vi } from "bun:test";
import { concurrentTest, fixedTimeProvider } from "tests/utils";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@/access/authorization/application/user-authorization-service";
import type { TaskRunRepo } from "@/tasks/task-run/application/task-run-repo";
import type { TaskRepo } from "@/tasks/task/application/task-repo";
import { TaskEntity } from "@/tasks/task/domain/task-entity";
import { TaskRunEntity } from "@/tasks/task-run/domain/task-run-entity";
import { claimTaskRuns } from "@/tasks/task-run/application/claim-task-runs";
import type { DbExecutor } from "@/lib/db/db-executor";
import type { Logger } from "@scarn/observability/logging";
import type { TerminalTaskRunHandlers } from "@/tasks/task-run/application/fail-terminal-task-runs";

const NOW = new Date("2026-07-01T12:00:00.000Z");

const fakeAuthz = (
  orgId: UuidV7 = createUuidV7(),
): UserAuthorizationService => ({
  actorId: createUuidV7(),
  hasProjectPermission: () => Promise.resolve(false),
  requireProjectMember: () =>
    Promise.reject(new Error("requireProjectMember is not used here")),
  requirePermissionOnProject: () => {
    throw new Error("requirePermissionOnProject is not used here");
  },
  requireProjectPermission: vi.fn(() =>
    Promise.resolve({ orgId, membership: null, isPublicNonMemberGrant: false }),
  ),
});

/**
 * A row shaped as `claimBatch` would return it: already `running`, with a
 * claim token — `claimTaskRuns` now gets its claimed entities
 * straight from `claimBatch`'s return value rather than reloading them.
 */
const claimedCandidate = (
  projectId: UuidV7,
  claimToken = createUuidV7(),
): TaskRunEntity =>
  TaskRunEntity.rehydrate({
    id: createUuidV7(),
    taskId: createUuidV7(),
    turn: 1,
    attempt: 1,
    projectId,
    workItemId: createUuidV7(),
    taskExecutionConfigId: createUuidV7(),
    kind: "agent",
    prompt: "Return a result payload.",
    status: "running",
    evaluatedAt: NOW,
    inputJson: {},
    claimedBy: "worker-a",
    claimToken,
    claimedAt: NOW,
    lastHeartbeatAt: NOW,
    leaseExpiresAt: new Date(NOW.getTime() + 30_000),
    startedAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
  });

/** Serves a queued agent Task for any run and saves whatever it is given. */
const fakeTaskRepo = (): TaskRepo =>
  ({
    lock: vi.fn((id: UuidV7) =>
      Promise.resolve(
        TaskEntity.create({
          id,
          projectId: createUuidV7(),
          workItemId: createUuidV7(),
          kind: "agent",
          prompt: "Return a result payload.",
          status: "queued",
          createdAt: NOW,
        }),
      ),
    ),
    save: vi.fn((task: TaskEntity) => Promise.resolve(task)),
  }) as unknown as TaskRepo;

const LOG_FEED = {
  url: "https://feed.example.com",
  tokenSecret: "log-feed-secret",
};

const claimInput = (projectId: UuidV7) => ({
  projectId,
  workerId: "worker-a",
  batchSize: 1,
  leaseDurationSeconds: 30,
});

/** Runs a transaction's callback straight away, on itself. */
const fakeDb = (): DbExecutor => {
  const db = {
    transaction: <T>(fn: (tx: DbExecutor) => Promise<T>) => fn(db),
  } as unknown as DbExecutor;
  return db;
};

const fakeHandlers = () => {
  const failTimedOut = vi.fn(() => Promise.reject(new Error("unused")));
  const failAbandoned = vi.fn(() => Promise.reject(new Error("unused")));
  const handlers: TerminalTaskRunHandlers = { failTimedOut, failAbandoned };
  return { handlers, failTimedOut, failAbandoned };
};

describe("claimTaskRuns", () => {
  concurrentTest(
    "passes the just-claimed entity straight through without reloading it",
    async () => {
      const projectId = createUuidV7();
      const claimed = claimedCandidate(projectId);
      const loadSpy = vi.fn(() => Promise.resolve(null));
      const taskRunRepo = {
        listExpiredRunningIds: vi.fn(() => Promise.resolve([])),
        claimBatch: vi.fn(() => Promise.resolve([claimed])),
        hasLaterRun: vi.fn(() => Promise.resolve(false)),
        load: loadSpy,
      } as unknown as TaskRunRepo;

      const claims = await claimTaskRuns(claimInput(projectId), {
        userAuthz: fakeAuthz(),
        taskRunRepo,
        taskRepo: fakeTaskRepo(),
        timeProvider: fixedTimeProvider(NOW),
        terminalTaskHandlers: fakeHandlers().handlers,
        logFeedConnection: null,
        dbExecutor: fakeDb(),
      });

      expect(claims).toHaveLength(1);
      expect(claims[0]?.task.id).toBe(claimed.id);
      expect(claims[0]?.claimToken).toBe(claimed.claimToken ?? "");
      expect(claims[0]?.logFeed).toBeNull();
      expect(loadSpy).not.toHaveBeenCalled();
    },
  );

  concurrentTest(
    "attaches a write token for the run's live log feed when it is configured",
    async () => {
      const projectId = createUuidV7();
      const orgId = createUuidV7();
      const claimed = claimedCandidate(projectId);
      const batch = [claimed, claimedCandidate(projectId)];
      const taskRunRepo = {
        listExpiredRunningIds: vi.fn(() => Promise.resolve([])),
        claimBatch: vi.fn(() => Promise.resolve(batch)),
        hasLaterRun: vi.fn(() => Promise.resolve(false)),
      } as unknown as TaskRunRepo;

      const claims = await claimTaskRuns(
        { ...claimInput(projectId), batchSize: 2 },
        {
          userAuthz: fakeAuthz(orgId),
          taskRunRepo,
          taskRepo: fakeTaskRepo(),
          timeProvider: fixedTimeProvider(NOW),
          terminalTaskHandlers: fakeHandlers().handlers,
          logFeedConnection: LOG_FEED,
          dbExecutor: fakeDb(),
        },
      );
      const [claim] = claims;

      const exp = NOW.getTime() / 1000 + 15 * 60;
      expect(claim?.logFeed).toMatchObject({
        url: `wss://feed.example.com/task-runs/${claimed.id}/ws`,
        expiresAt: new Date(exp * 1000).toISOString(),
      });
      const payload = claim?.logFeed?.token.split(".")[1] ?? "";
      expect(
        JSON.parse(Buffer.from(payload, "base64url").toString("utf8")),
      ).toEqual({
        tid: claimed.id,
        pid: projectId,
        oid: orgId,
        scope: "write",
        exp,
      });
      expect(claims[1]?.logFeed).not.toBeNull();
    },
  );

  concurrentTest(
    "routes timed-out and abandoned candidates to the terminal handlers before claiming",
    async () => {
      const projectId = createUuidV7();
      const timedOut = createUuidV7();
      const abandoned = createUuidV7();
      const claimBatch = vi.fn(() => Promise.resolve([]));
      const taskRunRepo = {
        listExpiredRunningIds: vi.fn(() =>
          Promise.resolve([
            { id: timedOut, status: "timeout" },
            { id: abandoned, status: "abandoned" },
          ]),
        ),
        claimBatch,
      } as unknown as TaskRunRepo;
      const fakes = fakeHandlers();
      const db = fakeDb();

      await claimTaskRuns(claimInput(projectId), {
        userAuthz: fakeAuthz(),
        taskRunRepo,
        taskRepo: fakeTaskRepo(),
        timeProvider: fixedTimeProvider(NOW),
        terminalTaskHandlers: fakes.handlers,
        logFeedConnection: null,
        dbExecutor: db,
      });

      expect(fakes.failTimedOut).toHaveBeenCalledWith(timedOut, db);
      expect(fakes.failAbandoned).toHaveBeenCalledWith(abandoned, db);
      expect(claimBatch).toHaveBeenCalledTimes(1);
    },
  );

  const emptyTaskRunRepo = () =>
    ({
      listExpiredRunningIds: vi.fn(() => Promise.resolve([])),
      claimBatch: vi.fn(() => Promise.resolve([])),
    }) as unknown as TaskRunRepo;

  concurrentTest(
    "records the machine's poll even when it claims nothing",
    async () => {
      const projectId = createUuidV7();
      const userAuthz = fakeAuthz();
      const recordProjectPoll = vi.fn(() => Promise.resolve(true));

      const claims = await claimTaskRuns(
        { ...claimInput(projectId), machineId: "m-0f3c9a" },
        {
          userAuthz,
          taskRunRepo: emptyTaskRunRepo(),
          taskRepo: fakeTaskRepo(),
          timeProvider: fixedTimeProvider(NOW),
          terminalTaskHandlers: fakeHandlers().handlers,
          logFeedConnection: null,
          machineRepo: { recordProjectPoll },
          dbExecutor: fakeDb(),
        },
      );

      expect(claims).toEqual([]);
      expect(recordProjectPoll).toHaveBeenCalledTimes(1);
      expect(recordProjectPoll).toHaveBeenCalledWith(
        {
          userId: userAuthz.actorId,
          machineId: "m-0f3c9a",
          projectId,
          now: NOW,
        },
        expect.anything(),
      );
    },
  );

  concurrentTest(
    "an old claim body without a machine id records no poll",
    async () => {
      const recordProjectPoll = vi.fn(() => Promise.resolve(true));

      const claims = await claimTaskRuns(claimInput(createUuidV7()), {
        userAuthz: fakeAuthz(),
        taskRunRepo: emptyTaskRunRepo(),
        taskRepo: fakeTaskRepo(),
        timeProvider: fixedTimeProvider(NOW),
        terminalTaskHandlers: fakeHandlers().handlers,
        logFeedConnection: null,
        machineRepo: { recordProjectPoll },
        dbExecutor: fakeDb(),
      });

      expect(claims).toEqual([]);
      expect(recordProjectPoll).not.toHaveBeenCalled();
    },
  );

  concurrentTest("a failed poll write does not fail the claim", async () => {
    const warn = vi.fn();
    const claims = await claimTaskRuns(
      { ...claimInput(createUuidV7()), machineId: "m-1" },
      {
        userAuthz: fakeAuthz(),
        taskRunRepo: emptyTaskRunRepo(),
        taskRepo: fakeTaskRepo(),
        timeProvider: fixedTimeProvider(NOW),
        terminalTaskHandlers: fakeHandlers().handlers,
        logFeedConnection: null,
        machineRepo: {
          recordProjectPoll: () => Promise.reject(new Error("db down")),
        },
        logger: { warn } as unknown as Logger,
        dbExecutor: fakeDb(),
      },
    );

    expect(claims).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
