import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { ProjectSecretEntity } from "../domain/secret-entity";
import { secretAad } from "../domain/secret-aad";
import type { SecretCipher } from "./secret-cipher";
import type { SecretRepo } from "./secret-repo";

export type RevealProjectSecretsDeps = {
  secretRepo: SecretRepo;
  secretCipher: SecretCipher;
  timeProvider: TimeProvider;
  dbExecutor?: DbExecutor | undefined;
};

/**
 * Decrypts the given project secrets and marks each one used, returning
 * their values by name. Decides nothing: the caller has already loaded the
 * secrets, chosen which to deliver and checked that the actor may read them
 * (for a Task run, a valid claim, `executions:write`, `sendToWorkers` and
 * `secret-values:read`).
 */
export const revealProjectSecrets = async (
  secrets: readonly ProjectSecretEntity[],
  deps: RevealProjectSecretsDeps,
): Promise<Map<string, string>> => {
  const now = deps.timeProvider.now();
  const values = new Map<string, string>();
  for (const secret of secrets) {
    values.set(
      secret.name,
      deps.secretCipher.decrypt(
        secret.encryptedValue,
        secretAad({ id: secret.id, owner: secret.owner }),
      ),
    );
    await deps.secretRepo.save(secret.markUsed(now), deps.dbExecutor);
  }
  return values;
};
