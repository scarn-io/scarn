import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { SecretDeliveryRepo } from "./secret-delivery-repo";

export const SECRET_DELIVERY_RETENTION_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1_000;

export type PruneSecretDeliveriesDeps = {
  secretDeliveryRepo: Pick<SecretDeliveryRepo, "deleteOlderThan">;
  timeProvider: TimeProvider;
};

/** Deletes secret delivery records older than the retention window. */
export const pruneSecretDeliveries = async (
  deps: PruneSecretDeliveriesDeps,
): Promise<{ deleted: number }> => {
  const cutoff = new Date(
    deps.timeProvider.now().getTime() - SECRET_DELIVERY_RETENTION_DAYS * DAY_MS,
  );
  const deleted = await deps.secretDeliveryRepo.deleteOlderThan(cutoff);
  return { deleted };
};
