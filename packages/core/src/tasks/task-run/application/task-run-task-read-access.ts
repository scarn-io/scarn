/**
 * Who may read another Task through a run's `scarn-get-task` and
 * `scarn-get-task-transcript` (decision 12 in `docs/plans/explicit-chats.md`):
 * the calling run holds its claim, the user who claimed it holds
 * `executions:read` on its project, and the requested Task is in that
 * project. Any Task's run may read; a Task in another project reads as not
 * found, so the check reveals nothing outside the run's project.
 */
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { TaskRepo } from "@scarn/core/tasks/task/application/task-repo";
import type { TaskEntity } from "@scarn/core/tasks/task/domain/task-entity";
import type { TaskRunEntity } from "../domain/task-run-entity";
import {
  assertClaimOwnership,
  requireClaimingUserProjectPermission,
} from "./task-run-claim-helpers";
import type { TaskRunRepo } from "./task-run-repo";

export type TaskRunTaskReadAccessDeps = {
  taskRunRepo: Pick<TaskRunRepo, "load">;
  taskRepo: Pick<TaskRepo, "load">;
  timeProvider: TimeProvider;
  createUserAuthorizationService: (actorId: UuidV7) => UserAuthorizationService;
};

export type TaskRunTaskReadAccess = {
  run: TaskRunEntity;
  task: TaskEntity;
  /** The run's claimer, to read as. */
  userAuthz: UserAuthorizationService;
};

export const authorizeTaskRunTaskRead = async (
  taskRunId: UuidV7,
  input: { claimToken: string; taskId: UuidV7 },
  deps: TaskRunTaskReadAccessDeps,
): Promise<Result<TaskRunTaskReadAccess, ResourceNotFoundError>> => {
  const run = await deps.taskRunRepo.load(taskRunId);
  if (!run) {
    return Result.err(new ResourceNotFoundError("Task", taskRunId));
  }
  assertClaimOwnership(run, input.claimToken, deps.timeProvider.now());
  const userAuthz = await requireClaimingUserProjectPermission(
    run,
    "executions:read",
    deps,
  );

  const task = await deps.taskRepo.load(input.taskId);
  if (!task || task.projectId !== run.projectId) {
    return Result.err(new ResourceNotFoundError("Task", input.taskId));
  }
  return Result.ok({ run, task, userAuthz });
};
