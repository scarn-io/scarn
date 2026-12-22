import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import {
  listStoreNamespacesInputSchema,
  type ListStoreNamespacesInput,
  type StoreNamespaceSummaryContract,
} from "../contracts/store-entry-contracts";
import type { StoreActor } from "../domain/store-actor";
import { requireStoreAccess, type StoreAccessDeps } from "./store-access";
import type { StoreEntryRepo } from "./store-entry-repo";

export type ListStoreNamespacesDeps = StoreAccessDeps & {
  storeEntryRepo: Pick<StoreEntryRepo, "listNamespaces">;
  timeProvider: TimeProvider;
  dbExecutor?: DbExecutor | undefined;
};

/**
 * The project's namespaces that hold live entries, in byte order, each with
 * its live entry count and bytes. A namespace exists only while it holds an
 * entry. Needs `store:read`; a Task run needs a store grant on any namespace.
 */
export const listStoreNamespaces = async (
  actor: StoreActor,
  input: ListStoreNamespacesInput,
  deps: ListStoreNamespacesDeps,
): Promise<StoreNamespaceSummaryContract[]> => {
  const parsed = listStoreNamespacesInputSchema.parse(input);
  const projectId = parseUuidV7(parsed.projectId);
  await requireStoreAccess(
    actor,
    projectId,
    null,
    "read",
    deps,
    deps.dbExecutor,
  );
  return await deps.storeEntryRepo.listNamespaces(
    projectId,
    deps.timeProvider.now(),
    deps.dbExecutor,
  );
};
