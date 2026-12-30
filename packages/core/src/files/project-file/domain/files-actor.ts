import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { isUnderFolder } from "@scarn/core/files/project-file/contracts/project-file-path";

/**
 * What a step may do under one folder (ADR 0037 decision 5). `write`
 * implies `read`; `delete` implies `write` with `overwrite`. The step
 * definition's `files` grant (`resource: "files"`) satisfies this shape.
 */
export type FilesGrant = {
  action: "read" | "write" | "delete";
  path: string;
  overwrite?: boolean | undefined;
};

/** `overwrite` asks for a write that may replace an existing file. */
export type FilesAction = "read" | "write" | "overwrite" | "delete";

/**
 * Who is calling Files: a person (through the API, CLI or UI), checked with
 * their own `files:read` / `files:write` and always allowed to overwrite
 * and delete; or a Task run's step, which needs both its step's grant on
 * the path and the claiming user's permission on the project, checked on
 * every call. The caller has already verified the run's claim.
 */
export type FilesActor =
  | { kind: "user"; userAuthz: UserAuthorizationService }
  | {
      kind: "taskRun";
      taskRunId: UuidV7;
      projectId: UuidV7;
      pipelineRunId: UuidV7 | null;
      claimedByUserId: UuidV7 | null;
      grants: readonly FilesGrant[];
    };

/** Where a run output (a Task run's artifact) came from. */
export type RunOutputOrigin = {
  projectId: UuidV7;
  taskRunId: UuidV7;
  pipelineRunId: UuidV7 | null;
};

/**
 * True when `output` is the Task run's own pipeline run's output, which
 * every step may read without a grant (ADR 0037 decision 5): its own
 * outputs, and any step's output in the same pipeline run.
 */
export const isOwnRunOutput = (
  actor: Extract<FilesActor, { kind: "taskRun" }>,
  output: RunOutputOrigin,
): boolean =>
  output.projectId === actor.projectId &&
  (output.taskRunId === actor.taskRunId ||
    (actor.pipelineRunId !== null &&
      output.pipelineRunId === actor.pipelineRunId));

const grantAllows = (grant: FilesGrant, action: FilesAction): boolean => {
  switch (grant.action) {
    case "delete":
      return true;
    case "write":
      return (
        action === "read" ||
        action === "write" ||
        (action === "overwrite" && grant.overwrite === true)
      );
    case "read":
      return action === "read";
  }
};

/** True when `grants` cover `action` on `path`, each grant covering its folder and everything below. */
export const filesGrantsCover = (
  grants: readonly FilesGrant[],
  action: FilesAction,
  path: string,
): boolean =>
  grants.some(
    (grant) => isUnderFolder(path, grant.path) && grantAllows(grant, action),
  );
