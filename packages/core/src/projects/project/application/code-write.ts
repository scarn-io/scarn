import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { CoreError } from "@scarn/core/lib/errors";
import type { ProjectPermissionGrant } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { ProjectMembership } from "../domain/project-membership";
import { hasProjectPermission } from "../contracts/project-permission";
import type { ProjectRepo } from "./project-repo";

/**
 * 403 `CODE_WRITE_REQUIRED`: a Task that writes to the project's repo (it
 * holds the repo grant) can only start for someone holding `code:write`
 * (decision 7 of `docs/plans/github-app-repo-access.md`).
 */
export class CodeWriteRequiredError extends CoreError {
  constructor(message: string, meta?: Record<string, unknown>) {
    super({
      code: "CODE_WRITE_REQUIRED",
      message,
      status: 403,
      meta: { permission: "code:write", ...meta },
    });
  }
}

/** Whether `membership` holds `code:write`; a non-member never does. */
export const membershipMayWriteCode = (
  membership: ProjectMembership | null,
): boolean =>
  membership !== null &&
  hasProjectPermission(membership.permissions, "code:write");

/**
 * Refuses a person's start of a Task that writes to the repo when the grant
 * they started it with doesn't include `code:write`.
 */
export const requireStarterMayWriteCode = (
  grant: Pick<ProjectPermissionGrant, "membership">,
): void => {
  if (!membershipMayWriteCode(grant.membership)) {
    throw new CodeWriteRequiredError(
      "This writes to the project's repo, which needs the code:write permission on this project",
    );
  }
};

/** Whether `userId` holds `code:write` on the project, read in `tx`. */
export const userMayWriteCode = async (
  projectId: UuidV7,
  userId: UuidV7,
  deps: { projectRepo: Pick<ProjectRepo, "loadAccess"> },
  tx: DbExecutor,
): Promise<boolean> =>
  membershipMayWriteCode(
    (await deps.projectRepo.loadAccess(projectId, userId, tx))?.membership ??
      null,
  );
