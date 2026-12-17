import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";

/**
 * The project secrets key connections read, as the connections context sees
 * them. Values are only ever read on the server, to fill a key connection's
 * headers; they are never logged, stored elsewhere or returned to a caller.
 */
export interface ManagedKeySecrets {
  /** Which of `names` the project has a secret for. */
  existingProjectSecretNames(
    projectId: UuidV7,
    names: readonly string[],
    dbExecutor?: DbExecutor,
  ): Promise<Set<string>>;
  /**
   * The values of the project's secrets named in `names`; a name with no
   * secret is absent from the map.
   */
  readProjectSecretValues(
    projectId: UuidV7,
    names: readonly string[],
  ): Promise<Map<string, string>>;
}
