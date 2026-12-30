import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { CoreValidationError } from "@scarn/core/lib/errors";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import {
  applyStoreWritesInputSchema,
  type AppliedStoreWritesContract,
  type ApplyStoreWritesInput,
} from "../contracts/store-entry-contracts";
import { storeEntryToContract } from "./store-entry-contract-mapper";
import type { StoreActor } from "../domain/store-actor";
import {
  isStoreKey,
  isValidStoreTtlSeconds,
  parseStoreNamespace,
  STORE_ERROR_CODES,
  STORE_MAX_WRITES_PER_APPLY,
  StoreWritesRefusedError,
  storeValueRefusal,
  storeValueSizeBytes,
  type StoreWriteRefusal,
} from "../domain/store-entry";
import { requireStoreAccess, type StoreAccessDeps } from "./store-access";
import type { StoreEntryRepo, StoreWrite } from "./store-entry-repo";
import {
  loadStorePlan,
  meterStoreBytes,
  type StoreUsageMeteringDeps,
} from "./store-usage-metering";

export type ApplyStoreWritesDeps = StoreAccessDeps &
  StoreUsageMeteringDeps & {
    storeEntryRepo: Pick<StoreEntryRepo, "applyWrites">;
    timeProvider: TimeProvider;
    dbExecutor?: DbExecutor | undefined;
  };

type ParsedInput = ReturnType<typeof applyStoreWritesInputSchema.parse>;

/** Every write the batch asks for that passes the checks, and every refusal. */
const validateWrites = (
  parsed: ParsedInput,
  now: Date,
): { writes: StoreWrite[]; refusals: StoreWriteRefusal[] } => {
  const deleteKeys = new Set(Object.keys(parsed.delete));
  const refusals: StoreWriteRefusal[] = [];
  const writes: StoreWrite[] = [];

  for (const [key, set] of Object.entries(parsed.set)) {
    if (!isStoreKey(key)) {
      refusals.push({ key, code: STORE_ERROR_CODES.keyInvalid });
      continue;
    }
    if (deleteKeys.has(key)) {
      refusals.push({ key, code: STORE_ERROR_CODES.duplicateKey });
      continue;
    }
    if (
      set.ttlSeconds !== undefined &&
      !isValidStoreTtlSeconds(set.ttlSeconds)
    ) {
      refusals.push({ key, code: STORE_ERROR_CODES.ttlInvalid });
      continue;
    }
    const valueRefusal = storeValueRefusal(set.value);
    if (valueRefusal) {
      refusals.push({ key, code: valueRefusal });
      continue;
    }
    writes.push({
      kind: "set",
      key,
      value: set.value,
      sizeBytes: storeValueSizeBytes(set.value),
      expiresAt:
        set.ttlSeconds === undefined
          ? null
          : new Date(now.getTime() + set.ttlSeconds * 1000),
      ifVersion: set.ifVersion,
    });
  }

  for (const [key, deletion] of Object.entries(parsed.delete)) {
    if (!isStoreKey(key)) {
      refusals.push({ key, code: STORE_ERROR_CODES.keyInvalid });
      continue;
    }
    if (key in parsed.set) {
      continue;
    }
    writes.push({ kind: "delete", key, ifVersion: deletion.ifVersion });
  }

  return { writes, refusals };
};

/**
 * Writes several keys of one namespace all or nothing: every set and delete
 * commits in one transaction, or none does. Each write is checked (key,
 * TTL, value size, the secret check, a key in both `set` and `delete`, its
 * `ifVersion`) and every refusal is collected, so one
 * `StoreWritesRefusedError` names each failing key. The entry cap (from the
 * org's plan) counts the call's net new keys. The net byte change is added
 * to the org's `storageBytes` in the same transaction; growth past the
 * org's storage cap throws `UsageLimitExceededError` and writes nothing.
 * A single set or delete is this with one write.
 *
 * Writes are never rolled back afterwards and never tied to a run's
 * outcome. See `docs/adr/0036-project-store.md`.
 */
export const applyStoreWrites = async (
  actor: StoreActor,
  input: ApplyStoreWritesInput,
  deps: ApplyStoreWritesDeps,
): Promise<AppliedStoreWritesContract> => {
  const parsed = applyStoreWritesInputSchema.parse(input);
  const projectId = parseUuidV7(parsed.projectId);
  const namespace = parseStoreNamespace(parsed.namespace);
  const writeCount =
    Object.keys(parsed.set).length + Object.keys(parsed.delete).length;
  if (writeCount > STORE_MAX_WRITES_PER_APPLY) {
    throw new CoreValidationError(
      `One call may make at most ${String(STORE_MAX_WRITES_PER_APPLY)} writes; this one makes ${String(writeCount)}`,
      STORE_ERROR_CODES.tooManyWrites,
      { limit: STORE_MAX_WRITES_PER_APPLY, writes: writeCount },
    );
  }

  const db = deps.dbExecutor ?? getDb();
  const now = deps.timeProvider.now();
  const { writes, refusals } = validateWrites(parsed, now);

  return await db.transaction(async (tx) => {
    const writer = await requireStoreAccess(
      actor,
      projectId,
      namespace,
      "write",
      deps,
      tx,
    );
    const plan = await loadStorePlan(projectId, now, deps, tx);
    const outcome = await deps.storeEntryRepo.applyWrites(tx, {
      projectId,
      namespace,
      writes,
      ...writer,
      now,
      maxEntries:
        refusals.length === 0 ? plan.limits.maxStoreEntriesPerProject : null,
    });
    const allRefusals = outcome.ok
      ? refusals
      : [...refusals, ...outcome.conflicts];
    if (!outcome.ok || allRefusals.length > 0) {
      throw new StoreWritesRefusedError(allRefusals);
    }
    await meterStoreBytes(plan, outcome.delta.bytes, deps, tx);
    return {
      written: outcome.written.map(storeEntryToContract),
      deleted: writes
        .filter((write) => write.kind === "delete")
        .map((write) => write.key),
      delta: outcome.delta,
    };
  });
};
