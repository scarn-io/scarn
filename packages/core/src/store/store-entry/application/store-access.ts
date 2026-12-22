import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  CoreValidationError,
  ResourceNotFoundError,
} from "@scarn/core/lib/errors";
import {
  requireClaimingUserProjectPermission,
  type ClaimingUserDeps,
} from "@scarn/core/tasks/task-run/application/task-run-claim-helpers";
import {
  storeGrantsCover,
  type StoreAction,
  type StoreActor,
} from "../domain/store-actor";
import { STORE_ERROR_CODES } from "../domain/store-entry";

export type StoreAccessDeps = ClaimingUserDeps;

/** Who a write is recorded as. */
export type StoreWriter = {
  updatedByUserId: UuidV7 | null;
  updatedByTaskRunId: UuidV7 | null;
};

/**
 * Checks `actor` may `action` the store of `projectId`: a person needs
 * `store:<action>`; a Task run needs its step's grant on `namespace` (any
 * store grant when `namespace` is null) and the claiming user's
 * `store:<action>`. Throws otherwise, and returns who to record a write as.
 */
export const requireStoreAccess = async (
  actor: StoreActor,
  projectId: UuidV7,
  namespace: string | null,
  action: StoreAction,
  deps: StoreAccessDeps,
  dbExecutor?: DbExecutor,
): Promise<StoreWriter> => {
  const permission = `store:${action}`;
  if (actor.kind === "user") {
    await actor.userAuthz.requireProjectPermission({
      projectId,
      permission,
      dbExecutor,
    });
    return {
      updatedByUserId: actor.userAuthz.actorId,
      updatedByTaskRunId: null,
    };
  }

  if (actor.projectId !== projectId) {
    throw new ResourceNotFoundError("Project", projectId);
  }
  const covered =
    namespace === null
      ? actor.grants.length > 0
      : storeGrantsCover(actor.grants, action, namespace);
  if (!covered) {
    throw new CoreValidationError(
      namespace === null
        ? `This step has no store grant`
        : `This step may not ${action} store namespace ${JSON.stringify(namespace)}: it has no store ${action} grant on it`,
      STORE_ERROR_CODES.grantMissing,
      { action, namespace },
    );
  }
  await requireClaimingUserProjectPermission(
    {
      id: actor.taskRunId,
      projectId: actor.projectId,
      claimedByUserId: actor.claimedByUserId,
    },
    permission,
    deps,
    dbExecutor,
  );
  return {
    updatedByUserId: actor.claimedByUserId,
    updatedByTaskRunId: actor.taskRunId,
  };
};
