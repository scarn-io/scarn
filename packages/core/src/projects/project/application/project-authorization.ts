import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { CoreError } from "@scarn/core/lib/errors";
import { ANONYMOUS_ACTOR_ID } from "@scarn/core/access/authorization/anonymous-actor";
import type { ProjectPermissionGrant } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { ProjectAccess } from "../domain/project-access";
import type { ProjectEntity } from "../domain/project-entity";
import {
  hasProjectPermission,
  type ProjectPermission,
} from "../contracts/project-permission";
import { PUBLIC_PROJECT_PERMISSIONS } from "../contracts/project-role";

/**
 * The grant-resolution rules shared by `assertProjectPermission` and
 * `resolveProjectPermissionGrant`:
 *
 * 1. An explicit membership grant always wins (member + has the permission).
 * 2. Failing that, a permission in `PUBLIC_PROJECT_PERMISSIONS` on a
 *    `visibility: "public"` project is granted to ANY actor — member or not,
 *    anonymous or authenticated — without a membership row. Nothing else
 *    falls back: not secrets, settings, integrations, files, store, pipelines,
 *    members or code reads, and never a write.
 */
const resolvePermissionGrant = (
  { orgId, visibility, membership }: ProjectAccess,
  permission: ProjectPermission,
): ProjectPermissionGrant | null => {
  if (membership && hasProjectPermission(membership.permissions, permission)) {
    return { orgId, membership, isPublicNonMemberGrant: false };
  }

  if (
    visibility === "public" &&
    PUBLIC_PROJECT_PERMISSIONS.includes(permission)
  ) {
    // A real member (even one lacking this exact permission) is granted here
    // too, but is deliberately NEVER flagged as a public non-member grant:
    // their reads are real project activity from an actual team member and
    // must still count toward the owning org's own quota. Only a caller with
    // no membership row at all — anonymous or a logged-in stranger — gets the
    // quota exemption (see `ProjectPermissionGrant.isPublicNonMemberGrant`).
    return { orgId, membership, isPublicNonMemberGrant: !membership };
  }

  return null;
};

/**
 * Non-throwing counterpart to `assertProjectPermission`, for call sites that
 * need a permission check to gate behavior (drop a param, zero out a count)
 * rather than reject the request. `list-work-items-by-project.ts` uses this
 * for its `comments:read` gate on `awaitingApproval` (decisions 13/14 of
 * `docs/plans/awaiting-approval-filter.md`): a caller lacking that permission
 * still gets a 200, just with the filter silently ignored, so a hard 403
 * would be the wrong shape here.
 */
export const resolveProjectPermissionGrant = (
  project: ProjectEntity,
  userId: UuidV7,
  permission: ProjectPermission,
): ProjectPermissionGrant | null =>
  resolvePermissionGrant(project.accessFor(userId), permission);

/** `resolveProjectPermissionGrant` on the actor's already loaded `ProjectAccess`. */
export const resolveProjectAccessPermissionGrant = (
  access: ProjectAccess,
  permission: ProjectPermission,
): ProjectPermissionGrant | null => resolvePermissionGrant(access, permission);

/**
 * The single choke point every project-scoped permission check runs through,
 * on the actor's `ProjectAccess` (visibility + own membership).
 *
 * Resolution order: `resolvePermissionGrant`'s two grant paths, above; failing
 * both:
 *
 * 3. The synthetic anonymous actor (no session at all) is denied with 401
 *    rather than 403: it never has a real session to be "forbidden" from, so
 *    the caller should be told to authenticate, not that it lacks permission.
 * 4. Any other actor is denied with 403, same as always.
 */
export const assertProjectAccessPermission = (
  access: ProjectAccess,
  userId: UuidV7,
  permission: ProjectPermission,
): ProjectPermissionGrant => {
  const grant = resolvePermissionGrant(access, permission);
  if (grant) {
    return grant;
  }

  if (userId === ANONYMOUS_ACTOR_ID) {
    throw new CoreError({
      code: "UNAUTHORIZED",
      message: "Authentication required",
      status: 401,
    });
  }

  if (!access.membership) {
    throw new CoreError({
      code: "PROJECT_FORBIDDEN",
      message: "You are not a member of this project",
      status: 403,
      meta: { permission },
    });
  }

  throw new CoreError({
    code: "PROJECT_FORBIDDEN",
    message: `You do not have the ${permission} permission on this project`,
    status: 403,
    meta: { permission },
  });
};

/** `assertProjectAccessPermission` on a fully loaded project. */
export const assertProjectPermission = (
  project: ProjectEntity,
  userId: UuidV7,
  permission: ProjectPermission,
): ProjectPermissionGrant =>
  assertProjectAccessPermission(project.accessFor(userId), userId, permission);
