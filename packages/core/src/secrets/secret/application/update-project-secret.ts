import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { getDb } from "@scarn/core/lib/db";
import type { InMemoryDomainEventDispatcher } from "@scarn/core/lib/domain-events/in-memory-domain-event-dispatcher";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { SecretDeliveryRepo } from "@scarn/core/secrets/secret-delivery/application/secret-delivery-repo";
import {
  updateProjectSecretSchema,
  type ProjectSecretContract,
  type UpdateProjectSecretInput,
} from "../contracts/project-secret-contracts";
import { ProjectSecretRemovedDomainEvent } from "../domain/project-secret-removed.domain-event";
import { secretAad } from "../domain/secret-aad";
import { projectSecretOwner } from "../domain/secret-owner";
import type { SecretCipher } from "./secret-cipher";
import type { SecretRepo } from "./secret-repo";
import {
  asProjectSecret,
  projectSecretToContract,
  type ProjectSecretContractMapperDeps,
} from "./project-secret-contract-mapper";

export type UpdateProjectSecretArgs = {
  projectId: UuidV7;
  secretId: UuidV7;
  update: UpdateProjectSecretInput;
};

export type UpdateProjectSecretDeps = ProjectSecretContractMapperDeps & {
  userAuthz: UserAuthorizationService;
  secretRepo: SecretRepo;
  secretDeliveryRepo: Pick<SecretDeliveryRepo, "lastPerSecret">;
  secretCipher: SecretCipher;
  timeProvider: TimeProvider;
  domainEventDispatcher: InMemoryDomainEventDispatcher;
};

/**
 * Renames a project secret, replaces its value, changes `sendToWorkers`, or
 * any mix in one save. Setting `sendToWorkers` to its current value is a
 * no-op for that field.
 * Requires `secrets:write`. A secret of another project is a 404; a name the
 * project already uses is `SECRET_NAME_TAKEN` (409). A rename publishes
 * {@link ProjectSecretRemovedDomainEvent} for the old name in the same
 * transaction: whatever read the secret by that name no longer finds it.
 */
export const updateProjectSecret = async (
  input: UpdateProjectSecretArgs,
  deps: UpdateProjectSecretDeps,
): Promise<ProjectSecretContract> => {
  await deps.userAuthz.requireProjectPermission({
    projectId: input.projectId,
    permission: "secrets:write",
  });
  const { name, value, sendToWorkers } = updateProjectSecretSchema.parse(
    input.update,
  );
  const now = deps.timeProvider.now();
  const actorId = deps.userAuthz.actorId;
  const owner = projectSecretOwner(input.projectId);

  const found = await deps.secretRepo.findByIdForOwner(input.secretId, owner);
  if (!found) {
    throw new ResourceNotFoundError("secret", input.secretId);
  }

  let secret = asProjectSecret(found);
  if (name !== undefined) {
    secret = secret.rename(name, now, actorId);
  }
  if (value !== undefined) {
    secret = secret.replaceValue(
      {
        encryptedValue: deps.secretCipher.encrypt(
          value,
          secretAad({ id: secret.id, owner }),
        ),
        lastFour: value.slice(-4),
      },
      now,
      actorId,
    );
  }
  if (sendToWorkers !== undefined && sendToWorkers !== secret.sendToWorkers) {
    secret = secret.withSendToWorkers(sendToWorkers, now, actorId);
  }

  const renamedFrom = secret.name === found.name ? null : found.name;
  const saved = await getDb().transaction(async (tx) => {
    const written = await deps.secretRepo.save(secret, tx);
    if (renamedFrom !== null) {
      await deps.domainEventDispatcher.publish(
        [
          new ProjectSecretRemovedDomainEvent(
            {
              projectId: input.projectId,
              name: renamedFrom,
              actorUserId: actorId,
            },
            now,
          ),
        ],
        tx,
      );
    }
    return written;
  });
  return await projectSecretToContract(
    saved,
    deps,
    await deps.secretDeliveryRepo.lastPerSecret(input.projectId),
  );
};
