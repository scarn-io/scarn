import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import {
  getStoreUsageInputSchema,
  type GetStoreUsageInput,
  type StoreUsageContract,
} from "../contracts/store-entry-contracts";
import type { StoreActor } from "../domain/store-actor";
import { requireStoreAccess, type StoreAccessDeps } from "./store-access";
import type { StoreEntryRepo } from "./store-entry-repo";
import {
  loadStorePlan,
  type StoreUsageMeteringDeps,
} from "./store-usage-metering";

export type GetStoreUsageDeps = StoreAccessDeps &
  StoreUsageMeteringDeps & {
    storeEntryRepo: Pick<StoreEntryRepo, "usageByProject">;
    timeProvider: TimeProvider;
    dbExecutor?: DbExecutor | undefined;
  };

/**
 * A project's live store entry count and bytes, over unexpired entries,
 * with its plan's caps (`null` for none). `maxStorageBytes` is the org's
 * cap, shared with artifacts, logs and sessions. Needs `store:read`; a Task
 * run needs a store grant on any namespace.
 */
export const getStoreUsage = async (
  actor: StoreActor,
  input: GetStoreUsageInput,
  deps: GetStoreUsageDeps,
): Promise<StoreUsageContract> => {
  const parsed = getStoreUsageInputSchema.parse(input);
  const projectId = parseUuidV7(parsed.projectId);
  await requireStoreAccess(
    actor,
    projectId,
    null,
    "read",
    deps,
    deps.dbExecutor,
  );
  const now = deps.timeProvider.now();
  const usage = await deps.storeEntryRepo.usageByProject(
    projectId,
    now,
    deps.dbExecutor,
  );
  const plan = await loadStorePlan(projectId, now, deps, deps.dbExecutor);
  return {
    ...usage,
    limits: {
      maxEntries: plan.limits.maxStoreEntriesPerProject,
      maxStorageBytes: plan.limits.maxStorageBytes,
    },
  };
};
