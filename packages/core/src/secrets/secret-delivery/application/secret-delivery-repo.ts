import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type {
  LastSecretDelivery,
  SecretDelivery,
} from "../domain/secret-delivery";

/** The per-project record of project secrets delivered to workers. */
export interface SecretDeliveryRepo {
  record(
    deliveries: readonly SecretDelivery[],
    dbExecutor?: DbExecutor,
  ): Promise<void>;
  /**
   * Each of the project's secrets' newest delivery, keyed by secret ID.
   * Secrets never delivered are absent.
   */
  lastPerSecret(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<Map<UuidV7, LastSecretDelivery>>;
  /** Deletes deliveries before `cutoff`. Returns how many it deleted. */
  deleteOlderThan(cutoff: Date, dbExecutor?: DbExecutor): Promise<number>;
}
