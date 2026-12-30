import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import {
  listStoreEntriesInputSchema,
  type ListStoreEntriesInput,
  type StoreEntryPageContract,
} from "../contracts/store-entry-contracts";
import { storeEntryToContract } from "./store-entry-contract-mapper";
import type { StoreActor } from "../domain/store-actor";
import { parseStoreNamespace } from "../domain/store-entry";
import { STORE_LIST_PAGE_SIZE } from "../contracts/store-entry-limits";
import { requireStoreAccess, type StoreAccessDeps } from "./store-access";
import type { StoreEntryRepo } from "./store-entry-repo";

export type ListStoreEntriesDeps = StoreAccessDeps & {
  storeEntryRepo: Pick<StoreEntryRepo, "list">;
  timeProvider: TimeProvider;
  dbExecutor?: DbExecutor | undefined;
};

/**
 * A page of a namespace's live entries whose key starts with `prefix`, in
 * key order, after `after`. Needs `store:read`.
 */
export const listStoreEntries = async (
  actor: StoreActor,
  input: ListStoreEntriesInput,
  deps: ListStoreEntriesDeps,
): Promise<StoreEntryPageContract> => {
  const parsed = listStoreEntriesInputSchema.parse(input);
  const projectId = parseUuidV7(parsed.projectId);
  const namespace = parseStoreNamespace(parsed.namespace);
  await requireStoreAccess(
    actor,
    projectId,
    namespace,
    "read",
    deps,
    deps.dbExecutor,
  );
  const page = await deps.storeEntryRepo.list(
    projectId,
    namespace,
    {
      prefix: parsed.prefix,
      after: parsed.after,
      limit: parsed.limit ?? STORE_LIST_PAGE_SIZE,
      now: deps.timeProvider.now(),
    },
    deps.dbExecutor,
  );
  return {
    items: page.items.map(storeEntryToContract),
    nextAfter: page.nextAfter,
  };
};
