import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import type { MachineRepo } from "./machine-repo";

/**
 * Forgets one of the caller's machines and its project links. Another user's
 * machine id is a 404, like a missing one. A worker still running on the
 * machine records it again at its next token request.
 */
export const removeMachine = async (
  machineId: string,
  deps: {
    userAuthz: Pick<UserAuthorizationService, "actorId">;
    machineRepo: Pick<MachineRepo, "remove">;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<{ deleted: true }> => {
  const removed = await deps.machineRepo.remove(
    deps.userAuthz.actorId,
    machineId,
    deps.dbExecutor,
  );
  if (!removed) {
    throw new ResourceNotFoundError("Machine", machineId);
  }
  return { deleted: true };
};
