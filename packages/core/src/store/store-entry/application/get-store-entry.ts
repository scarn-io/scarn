import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import {
  getStoreEntryInputSchema,
  type GetStoreEntryInput,
  type StoreEntryContract,
} from "../contracts/store-entry-contracts";
import { storeEntryToContract } from "./store-entry-contract-mapper";
import type { StoreActor } from "../domain/store-actor";
import { parseStoreKey, parseStoreNamespace } from "../domain/store-entry";
import { requireStoreAccess, type StoreAccessDeps } from "./store-access";
import type { StoreEntryRepo } from "./store-entry-repo";

export type GetStoreEntryDeps = StoreAccessDeps & {
  storeEntryRepo: Pick<StoreEntryRepo, "get">;
  timeProvider: TimeProvider;
  dbExecutor?: DbExecutor | undefined;
};

/** One store entry, or null when it's missing or expired. Needs `store:read`. */
export const getStoreEntry = async (
  actor: StoreActor,
  input: GetStoreEntryInput,
  deps: GetStoreEntryDeps,
): Promise<StoreEntryContract | null> => {
  const parsed = getStoreEntryInputSchema.parse(input);
  const projectId = parseUuidV7(parsed.projectId);
  const namespace = parseStoreNamespace(parsed.namespace);
  const key = parseStoreKey(parsed.key);
  await requireStoreAccess(
    actor,
    projectId,
    namespace,
    "read",
    deps,
    deps.dbExecutor,
  );
  const entry = await deps.storeEntryRepo.get(
    projectId,
    namespace,
    key,
    deps.timeProvider.now(),
    deps.dbExecutor,
  );
  return entry ? storeEntryToContract(entry) : null;
};
