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
  filesGrantsCover,
  type FilesAction,
  type FilesActor,
} from "../domain/files-actor";
import { FILES_ERROR_CODES } from "../contracts/project-file-limits";

export type FilesAccessDeps = ClaimingUserDeps;

/** Who a write is recorded as. */
export type FilesWriter = {
  updatedByUserId: UuidV7 | null;
  updatedByTaskRunId: UuidV7 | null;
};

export type FilesAccessOptions = {
  /**
   * The caller has established that `path` is an output of the Task run's
   * own pipeline run under `/runs`, which every step may read without a
   * grant. Only honoured for `read`.
   */
  ownRunOutput?: boolean;
};

const permissionFor = (action: FilesAction): string =>
  action === "read" ? "files:read" : "files:write";

/**
 * Checks `actor` may `action` `path` in the Files of `projectId`: a person
 * needs `files:read` to read and `files:write` for anything else; a Task run
 * needs its step's grant covering `path` (unless it reads its own run's
 * output) and the claiming user's same permission. Throws otherwise, and
 * returns who to record a write as.
 */
export const requireFilesAccess = async (
  actor: FilesActor,
  projectId: UuidV7,
  path: string,
  action: FilesAction,
  deps: FilesAccessDeps,
  dbExecutor?: DbExecutor,
  options: FilesAccessOptions = {},
): Promise<FilesWriter> => {
  const permission = permissionFor(action);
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
  const grantFree = action === "read" && options.ownRunOutput === true;
  if (!grantFree && !filesGrantsCover(actor.grants, action, path)) {
    throw new CoreValidationError(
      `This step may not ${action} ${JSON.stringify(path)}: it has no files ${action} grant covering it`,
      FILES_ERROR_CODES.grantMissing,
      { action, path },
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
