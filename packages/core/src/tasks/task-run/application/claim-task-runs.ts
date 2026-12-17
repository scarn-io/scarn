import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import {
  claimTaskRunsInputSchema,
  type ClaimTaskRunsInput,
  type TaskRunClaimContract,
} from "../contracts/task-run-contracts";
import type { TaskRepo } from "@scarn/core/tasks/task/application/task-repo";
import { syncTaskWithRun } from "@scarn/core/tasks/task/application/on-run-ended";
import type { TaskRunRepo } from "./task-run-repo";
import { taskRunEntityToContract } from "./task-run-contract-mapper";
import type { TerminalTaskRunHandlers } from "./fail-terminal-task-runs";
import type { LogFeedConnectionConfig } from "@scarn/core/tasks/task-log/application/log-feed-store";
import { buildLogFeedToken } from "@scarn/core/tasks/task-log/application/issue-log-feed-token";
import type { Logger } from "@scarn/observability/logging";
import type { MachineRepo } from "@scarn/core/machines/machine/application/machine-repo";
import { recordMachinePoll } from "@scarn/core/machines/machine/application/record-machine-report";
import { membershipMayWriteCode } from "@scarn/core/projects/project/application/code-write";

/**
 * Small, fixed pad on top of `batchSize` for how many timed-out and abandoned
 * runs one claim fails before claiming.
 */
const CLAIMABLE_DETECTION_PAD = 5;

/**
 * Claims up to `batchSize` queued Tasks for a worker; their Tasks become
 * `running`. Before claiming, it
 * fails the oldest runs that ran past their deadline (`timeout`) or whose
 * worker stopped heartbeating (`abandoned`), through `terminalTaskHandlers`
 * so the pipeline side can advance their runs. Runs are claimed and their
 * Tasks synced in one transaction, so a chat deleted mid-claim either loses
 * the race outright or waits until the claim commits. Each claim carries a write
 * token for the run's live log feed, scoped to the project's org, when
 * `logFeedConnection` is set.
 *
 * A claimer without `code:write` on the project skips runs whose Task holds
 * the repo grant; they wait for a worker whose owner holds it (ADR 0031).
 *
 * With a `machineId`, records that the machine polled the project, whether or
 * not the poll claims anything (ADR 0028; throttled to once a minute).
 */
export const claimTaskRuns = async (
  input: ClaimTaskRunsInput,
  {
    userAuthz,
    taskRunRepo,
    taskRepo,
    timeProvider,
    terminalTaskHandlers: handlers,
    logFeedConnection,
    machineRepo,
    logger,
    dbExecutor,
  }: {
    userAuthz: UserAuthorizationService;
    taskRunRepo: TaskRunRepo;
    taskRepo: TaskRepo;
    timeProvider: TimeProvider;
    terminalTaskHandlers: TerminalTaskRunHandlers;
    logFeedConnection: LogFeedConnectionConfig | null;
    machineRepo?: Pick<MachineRepo, "recordProjectPoll"> | undefined;
    logger?: Logger | undefined;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<TaskRunClaimContract[]> => {
  const parsedInput = claimTaskRunsInputSchema.parse(input);
  const { orgId, membership } = await userAuthz.requireProjectPermission({
    projectId: parsedInput.projectId,
    permission: "executions:write",
  });
  const mayWriteCode = membershipMayWriteCode(membership);
  const now = timeProvider.now();
  if (machineRepo) {
    await recordMachinePoll(
      {
        userId: userAuthz.actorId,
        machineId: parsedInput.machineId,
        projectId: parsedInput.projectId,
        now,
      },
      { machineRepo, logger },
      dbExecutor,
    );
  }

  const expired = await taskRunRepo.listExpiredRunningIds(
    parsedInput.projectId,
    parsedInput.batchSize + CLAIMABLE_DETECTION_PAD,
    now,
    dbExecutor,
    parsedInput.workItemId,
  );

  for (const run of expired) {
    const failed =
      run.status === "timeout"
        ? handlers.failTimedOut(run.id, dbExecutor)
        : handlers.failAbandoned(run.id, dbExecutor);
    await failed.catch(() => undefined);
  }

  const claimed = await (dbExecutor ?? getDb()).transaction(async (tx) => {
    const runs = await taskRunRepo.claimBatch(
      parsedInput.projectId,
      parsedInput.batchSize,
      now,
      parsedInput.workerId,
      userAuthz.actorId,
      parsedInput.leaseDurationSeconds,
      tx,
      parsedInput.workItemId,
      parsedInput.machineId,
      mayWriteCode,
    );
    for (const run of runs) {
      await syncTaskWithRun(run, { taskRepo, taskRunRepo, timeProvider }, tx);
    }
    return runs;
  });

  const withTokens = claimed.flatMap((task) =>
    task.claimToken ? [{ task, claimToken: task.claimToken }] : [],
  );
  return Promise.all(
    withTokens.map(async ({ task, claimToken }) => ({
      task: taskRunEntityToContract(task),
      claimToken,
      logFeed: logFeedConnection
        ? await buildLogFeedToken(task, orgId, "write", {
            logFeedConnection,
            timeProvider,
          })
        : null,
    })),
  );
};
