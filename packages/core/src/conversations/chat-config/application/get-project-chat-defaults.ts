import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { ProjectRepo } from "@scarn/core/projects/project/application/project-repo";
import { type ProjectChatDefaults } from "../contracts/chat-defaults-contracts";
import { toProjectChatDefaults } from "./chat-defaults-contract-mapper";

/**
 * `GET /projects/:projectId/chat-defaults`: the project's chat defaults,
 * the config they give a new chat and who inherits them. Requires
 * `settings:read`.
 */
export const getProjectChatDefaults = async (
  { projectId }: { projectId: UuidV7 },
  deps: {
    userAuthz: UserAuthorizationService;
    projectRepo: Pick<ProjectRepo, "load">;
  },
): Promise<Result<ProjectChatDefaults, ResourceNotFoundError>> => {
  await deps.userAuthz.requireProjectPermission({
    projectId,
    permission: "settings:read",
  });
  const project = await deps.projectRepo.load(projectId);
  if (!project) {
    return Result.err(new ResourceNotFoundError("Project", projectId));
  }
  return Result.ok(toProjectChatDefaults(project.chatDefaults));
};
