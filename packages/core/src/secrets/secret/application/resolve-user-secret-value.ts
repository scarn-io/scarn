import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import { secretAad } from "../domain/secret-aad";
import { userSecretOwner } from "../domain/secret-owner";
import type { SecretCipher } from "./secret-cipher";
import type { SecretRepo } from "./secret-repo";

export type ResolveUserSecretValueDeps = {
  secretRepo: SecretRepo;
  secretCipher: SecretCipher;
  timeProvider: TimeProvider;
  dbExecutor?: DbExecutor | undefined;
};

export type ResolvedUserSecretValue = {
  secretId: UuidV7;
  name: string;
  value: string;
};

/**
 * Decrypts the `user_secret` `secretId` owned by `userId` and marks it used.
 * Returns null when that user has no user secret with that id (missing,
 * someone else's, or one of the fixed credential kinds), so the caller
 * phrases its own error. Does no authorization: the caller must already know
 * the value may be used on `userId`'s behalf (a connection they own, or one
 * they lent). Never exposed over HTTP.
 */
export const resolveUserSecretValue = async (
  input: { userId: UuidV7; secretId: UuidV7 },
  deps: ResolveUserSecretValueDeps,
): Promise<ResolvedUserSecretValue | null> => {
  const secret = await deps.secretRepo.findByIdForOwner(
    input.secretId,
    userSecretOwner(input.userId),
    deps.dbExecutor,
  );
  if (secret?.kind !== "user_secret") {
    return null;
  }
  const value = deps.secretCipher.decrypt(
    secret.encryptedValue,
    secretAad({ id: secret.id, owner: secret.owner }),
  );
  await deps.secretRepo.save(
    secret.markUsed(deps.timeProvider.now()),
    deps.dbExecutor,
  );
  return { secretId: secret.id, name: secret.name, value };
};
