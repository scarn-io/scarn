import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  CoreValidationError,
  ResourceNotFoundError,
} from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { ProjectPermission } from "@scarn/core/projects/project/contracts/project-permission";
import type { TaskRunEntity } from "../domain/task-run-entity";
import {
  assertClaimOwnership,
  requireClaimingUserProjectPermission,
  type ClaimingUserDeps,
} from "./task-run-claim-helpers";
import type { TaskRunRepo, TaskRunWorkItemAccess } from "./task-run-repo";

/** A code step's work-item call its step's grants don't cover. */
export const WORK_ITEM_GRANT_MISSING = "WORK_ITEM_GRANT_MISSING";

export const grantMissing = (
  message: string,
  meta?: Record<string, unknown>,
): CoreValidationError =>
  new CoreValidationError(message, WORK_ITEM_GRANT_MISSING, meta);

export type CodeStepWorkItemAccessDeps = ClaimingUserDeps & {
  taskRunRepo: Pick<TaskRunRepo, "loadWorkItemAccess">;
  timeProvider: TimeProvider;
};

export type CodeStepWorkItemAccess = TaskRunWorkItemAccess & {
  userAuthz: UserAuthorizationService;
};

/**
 * The checks every work-item call a run makes starts with: the run is live
 * under `claimToken` and the user who claimed it holds `permission` on its
 * project now. Reads the run's claim and its Task's kind, grants and work
 * item in one query. Returns them and the claiming user's actor to do the
 * work as.
 */
export const requireTaskRunWorkItemAccess = async (
  taskRunId: TaskRunEntity["id"],
  claimToken: string,
  permission: ProjectPermission,
  deps: CodeStepWorkItemAccessDeps,
  tx: DbExecutor,
): Promise<Result<CodeStepWorkItemAccess, ResourceNotFoundError>> => {
  const access = await deps.taskRunRepo.loadWorkItemAccess(taskRunId, tx);
  if (!access) {
    return Result.err(new ResourceNotFoundError("Task", taskRunId));
  }
  const { run, task } = access;
  assertClaimOwnership(run, claimToken, deps.timeProvider.now());
  const userAuthz = await requireClaimingUserProjectPermission(
    run,
    permission,
    deps,
    tx,
  );
  if (task.projectId !== run.projectId) {
    return Result.err(new ResourceNotFoundError("Task", task.id));
  }
  return Result.ok({ run, task, userAuthz });
};

/**
 * `requireTaskRunWorkItemAccess`, for a `code` step's run only.
 */
export const requireCodeStepWorkItemAccess = async (
  taskRunId: TaskRunEntity["id"],
  claimToken: string,
  permission: ProjectPermission,
  deps: CodeStepWorkItemAccessDeps,
  tx: DbExecutor,
): Promise<Result<CodeStepWorkItemAccess, ResourceNotFoundError>> => {
  const access = await requireTaskRunWorkItemAccess(
    taskRunId,
    claimToken,
    permission,
    deps,
    tx,
  );
  if (access.ok && access.value.task.kind !== "code") {
    throw grantMissing(
      `Only a code step's run may use this; task run ${access.value.run.id} is a '${access.value.task.kind}' step's`,
    );
  }
  return access;
};
