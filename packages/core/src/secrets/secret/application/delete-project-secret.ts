import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { getDb } from "@scarn/core/lib/db";
import type { InMemoryDomainEventDispatcher } from "@scarn/core/lib/domain-events/in-memory-domain-event-dispatcher";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { DeleteProjectSecretResponse } from "../contracts/project-secret-contracts";
import { ProjectSecretRemovedDomainEvent } from "../domain/project-secret-removed.domain-event";
import { projectSecretOwner } from "../domain/secret-owner";
import type { SecretRepo } from "./secret-repo";

type DeleteProjectSecretDeps = {
  userAuthz: UserAuthorizationService;
  secretRepo: SecretRepo;
  domainEventDispatcher: InMemoryDomainEventDispatcher;
  timeProvider: TimeProvider;
};

/**
 * Hard-deletes a project secret and publishes
 * {@link ProjectSecretRemovedDomainEvent} in the same transaction, so
 * whatever reads it by name (a key connection) learns it is gone. Requires
 * `secrets:write`. A secret of another project is a 404.
 */
export const deleteProjectSecret = async (
  input: { projectId: UuidV7; secretId: UuidV7 },
  deps: DeleteProjectSecretDeps,
): Promise<DeleteProjectSecretResponse> => {
  await deps.userAuthz.requireProjectPermission({
    projectId: input.projectId,
    permission: "secrets:write",
  });
  const owner = projectSecretOwner(input.projectId);
  await getDb().transaction(async (tx) => {
    const secret = await deps.secretRepo.findByIdForOwner(
      input.secretId,
      owner,
      tx,
    );
    if (!secret || !(await deps.secretRepo.delete(input.secretId, owner, tx))) {
      throw new ResourceNotFoundError("secret", input.secretId);
    }
    await deps.domainEventDispatcher.publish(
      [
        new ProjectSecretRemovedDomainEvent(
          {
            projectId: input.projectId,
            name: secret.name,
            actorUserId: deps.userAuthz.actorId,
          },
          deps.timeProvider.now(),
        ),
      ],
      tx,
    );
  });
  return { deleted: true };
};
