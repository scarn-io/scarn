import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { SecretCipher } from "@scarn/core/secrets/secret/application/secret-cipher";
import type { SecretRepo } from "@scarn/core/secrets/secret/application/secret-repo";
import { secretAad } from "@scarn/core/secrets/secret/domain/secret-aad";
import { projectSecretOwner } from "@scarn/core/secrets/secret/domain/secret-owner";
import type { ManagedKeySecrets } from "../application/managed-key-secrets";

/**
 * {@link ManagedKeySecrets} over the secrets context's repo and cipher. A
 * read for a key connection doesn't mark the secret used: that records a
 * run revealing it, and the relay never reveals it.
 */
export class SecretRepoManagedKeySecrets implements ManagedKeySecrets {
  constructor(
    private readonly deps: {
      secretRepo: SecretRepo;
      secretCipher: SecretCipher;
    },
  ) {}

  async existingProjectSecretNames(
    projectId: UuidV7,
    names: readonly string[],
    dbExecutor?: DbExecutor,
  ): Promise<Set<string>> {
    const wanted = new Set(names);
    const saved = await this.deps.secretRepo.listByOwner(
      projectSecretOwner(projectId),
      { kind: "project_secret" },
      dbExecutor,
    );
    return new Set(
      saved.map((secret) => secret.name).filter((name) => wanted.has(name)),
    );
  }

  async readProjectSecretValues(
    projectId: UuidV7,
    names: readonly string[],
  ): Promise<Map<string, string>> {
    const wanted = new Set(names);
    const saved = await this.deps.secretRepo.listByOwner(
      projectSecretOwner(projectId),
      { kind: "project_secret" },
    );
    const values = new Map<string, string>();
    for (const secret of saved) {
      if (wanted.has(secret.name)) {
        values.set(
          secret.name,
          this.deps.secretCipher.decrypt(
            secret.encryptedValue,
            secretAad({ id: secret.id, owner: secret.owner }),
          ),
        );
      }
    }
    return values;
  }
}
