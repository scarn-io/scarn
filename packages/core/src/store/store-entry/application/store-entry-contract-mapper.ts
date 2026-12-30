import type { StoreEntryContract } from "../contracts/store-entry-contracts";
import type { StoreEntryEntity } from "../domain/store-entry";

export const storeEntryToContract = (
  entry: StoreEntryEntity,
): StoreEntryContract => ({
  namespace: entry.namespace,
  key: entry.key,
  value: entry.value,
  version: entry.version,
  sizeBytes: entry.sizeBytes,
  expiresAt: entry.expiresAt?.toISOString() ?? null,
  updatedAt: entry.updatedAt.toISOString(),
  updatedByUserId: entry.updatedByUserId,
  updatedByTaskRunId: entry.updatedByTaskRunId,
});
