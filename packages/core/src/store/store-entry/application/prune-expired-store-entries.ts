import { defaultPlanId } from "@scarn/core/billing/plan/application/default-plan-id";
import type { UsageMeterRepo } from "@scarn/core/billing/usage-meter/application/usage-meter-repo";
import { currentBillingPeriod } from "@scarn/core/billing/usage-meter/domain/billing-period";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { StoreEntryRepo } from "./store-entry-repo";

export type PruneExpiredStoreEntriesDeps = {
  storeEntryRepo: Pick<StoreEntryRepo, "deleteExpired">;
  usageMeterRepo: Pick<UsageMeterRepo, "addUsage">;
  timeProvider: TimeProvider;
  dbExecutor?: DbExecutor | undefined;
  batchSize?: number | undefined;
  maxBatches?: number | undefined;
};

/**
 * Deletes expired store entries in bounded batches. Each batch takes the
 * bytes it freed off each owning org's `storageBytes` in the same
 * transaction as the delete.
 */
export const pruneExpiredStoreEntries = async (
  deps: PruneExpiredStoreEntriesDeps,
): Promise<{ bytesFreed: number; batches: number }> => {
  const batchSize = deps.batchSize ?? 500;
  const maxBatches = deps.maxBatches ?? 50;
  const db = deps.dbExecutor ?? getDb();
  const now = deps.timeProvider.now();
  const period = currentBillingPeriod(now);
  const result = { bytesFreed: 0, batches: 0 };
  for (let batch = 0; batch < maxBatches; batch++) {
    const freed = await db.transaction(async (tx) => {
      const byOrg = await deps.storeEntryRepo.deleteExpired(now, batchSize, tx);
      const inLockOrder = [...byOrg].sort((a, b) =>
        a.orgId.localeCompare(b.orgId),
      );
      for (const { orgId, bytes } of inLockOrder) {
        await deps.usageMeterRepo.addUsage(
          orgId,
          period,
          defaultPlanId(),
          { storageBytes: -bytes },
          tx,
        );
      }
      return byOrg;
    });
    if (freed.length === 0) break;
    result.batches += 1;
    result.bytesFreed += freed.reduce((sum, { bytes }) => sum + bytes, 0);
  }
  return result;
};
