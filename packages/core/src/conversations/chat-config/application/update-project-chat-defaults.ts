import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { ResourceNotFoundError } from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import {
  updateProjectChatDefaultsBodySchema,
  type ProjectChatDefaults,
  type UpdateProjectChatDefaultsBody,
} from "../contracts/chat-defaults-contracts";
import { toProjectChatDefaults } from "./chat-defaults-contract-mapper";
import {
  saveProjectChatDefaults,
  type SaveProjectChatDefaultsDeps,
} from "./save-project-chat-defaults";

/**
 * `PATCH /projects/:projectId/chat-defaults`: replaces the project's chat
 * defaults (`chatDefaults: null` resets them to the built-in defaults).
 * Requires `settings:write`; invalid defaults are a 422 and store nothing.
 * Changes apply to new conversations only.
 */
export const updateProjectChatDefaults = async (
  {
    projectId,
    body,
  }: { projectId: UuidV7; body: UpdateProjectChatDefaultsBody },
  deps: SaveProjectChatDefaultsDeps & {
    userAuthz: UserAuthorizationService;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<Result<ProjectChatDefaults, ResourceNotFoundError>> => {
  const { chatDefaults } = updateProjectChatDefaultsBodySchema.parse(body);
  await deps.userAuthz.requireProjectPermission({
    projectId,
    permission: "settings:write",
  });
  const run = async (tx: DbExecutor) =>
    await saveProjectChatDefaults({ projectId, chatDefaults }, deps, tx);
  const saved = deps.dbExecutor
    ? await deps.dbExecutor.transaction(run)
    : await getDb().transaction(run);
  return saved.ok
    ? Result.ok(toProjectChatDefaults(saved.value.chatDefaults))
    : saved;
};
