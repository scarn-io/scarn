import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type {
  TaskRunRepo,
  TaskRunSummary,
} from "@scarn/core/tasks/task-run/application/task-run-repo";
import type { TaskRunSummaryContract } from "@scarn/core/tasks/task-run/contracts/task-run-contracts";
import {
  getTaskInputSchema,
  type GetTaskInput,
} from "../contracts/task-contracts";
import type { TaskRepo } from "./task-repo";

const toIso = (value: Date | null): string | null =>
  value?.toISOString() ?? null;

const taskRunSummaryToContract = (
  run: TaskRunSummary,
): TaskRunSummaryContract => ({
  ...run,
  claimedAt: toIso(run.claimedAt),
  lastHeartbeatAt: toIso(run.lastHeartbeatAt),
  leaseExpiresAt: toIso(run.leaseExpiresAt),
  executionDeadlineAt: toIso(run.executionDeadlineAt),
  startedAt: toIso(run.startedAt),
  completedAt: toIso(run.completedAt),
  createdAt: run.createdAt.toISOString(),
  updatedAt: run.updatedAt.toISOString(),
});

/**
 * A Task's latest runs as summaries, oldest first. Older runs past the
 * repo's limit are left out; each run keeps its own `turn` and `attempt`.
 */
export const listTaskRuns = async (
  input: GetTaskInput,
  {
    userAuthz,
    taskRepo,
    taskRunRepo,
    dbExecutor,
  }: {
    userAuthz: UserAuthorizationService;
    taskRepo: TaskRepo;
    taskRunRepo: TaskRunRepo;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<Result<TaskRunSummaryContract[], ResourceNotFoundError>> => {
  const taskId = getTaskInputSchema.parse(input);
  const projectId = await taskRepo.loadProjectId(taskId, dbExecutor);
  if (!projectId) {
    return Result.err(new ResourceNotFoundError("Task", taskId));
  }

  await userAuthz.requireProjectPermission({
    projectId,
    permission: "executions:read",
  });
  const runs = await taskRunRepo.listSummariesByTaskId(
    taskId,
    undefined,
    dbExecutor,
  );
  return Result.ok(runs.map(taskRunSummaryToContract));
};
