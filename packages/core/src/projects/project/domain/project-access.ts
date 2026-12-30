import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { ProjectMembership } from "./project-membership";
import type { ProjectVisibility } from "../contracts/project-visibility";

/**
 * The slice of a project a permission check needs: its owning org, its
 * visibility and the actor's own membership row, if any. Lets authorization
 * run without loading every membership on the project.
 */
export type ProjectAccess = {
  orgId: UuidV7;
  visibility: ProjectVisibility;
  membership: ProjectMembership | null;
};
