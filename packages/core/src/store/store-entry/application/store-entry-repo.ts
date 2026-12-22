import type { AnyJsonValue } from "@scarn/core/common/contracts/json";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type {
  StoreEntryEntity,
  StoreKey,
  StoreNamespace,
  StoreWriteRefusal,
} from "../domain/store-entry";

/**
 * A write's condition: `0` means "only if the key doesn't exist", any other
 * number "only if the entry is still at this version". Absent means
 * unconditional.
 */
export type StoreIfVersion = number | undefined;

export type StoreSetWrite = {
  kind: "set";
  key: StoreKey;
  value: AnyJsonValue;
  sizeBytes: number;
  expiresAt: Date | null;
  ifVersion?: StoreIfVersion;
};

export type StoreDeleteWrite = {
  kind: "delete";
  key: StoreKey;
  ifVersion?: StoreIfVersion;
};

export type StoreWrite = StoreSetWrite | StoreDeleteWrite;

export type StoreWriteBatch = {
  projectId: UuidV7;
  namespace: StoreNamespace;
  writes: readonly StoreWrite[];
  updatedByUserId: UuidV7 | null;
  updatedByTaskRunId: UuidV7 | null;
  now: Date;
  /** The project's entry cap, or null for none. Counts the batch's net new keys. */
  maxEntries: number | null;
};

/** How a batch changed the project's store: live entries and stored bytes. */
export type StoreWriteDelta = { entries: number; bytes: number };

export type StoreWriteOutcome =
  | {
      ok: true;
      /** The entries the batch's sets left, in key order. */
      written: StoreEntryEntity[];
      delta: StoreWriteDelta;
    }
  | { ok: false; conflicts: StoreWriteRefusal[] };

export type StoreEntryPage = {
  items: StoreEntryEntity[];
  /** The last key on this page when there may be more, else null. */
  nextAfter: StoreKey | null;
};

export type StoreUsage = { entries: number; bytes: number };

export type StoreNamespaceUsage = StoreUsage & { namespace: StoreNamespace };

export type StoreBytesFreed = { orgId: UuidV7; bytes: number };

export type StoreEntryRepo = {
  /** The live entry, or null when it's missing or expired at `now`. */
  get(
    projectId: UuidV7,
    namespace: StoreNamespace,
    key: StoreKey,
    now: Date,
    dbExecutor?: DbExecutor,
  ): Promise<StoreEntryEntity | null>;
  /** Live entries whose key starts with `prefix`, after `after`, in key (byte) order. */
  list(
    projectId: UuidV7,
    namespace: StoreNamespace,
    options: {
      prefix?: string | undefined;
      after?: string | undefined;
      limit: number;
      now: Date;
    },
    dbExecutor?: DbExecutor,
  ): Promise<StoreEntryPage>;
  /**
   * The only write path. Locks the batch's keys (in a fixed order, so
   * overlapping batches can't deadlock), checks every `ifVersion`, then the
   * entry cap, then writes. A version mismatch writes nothing and returns
   * every conflicting key; going past `maxEntries` throws
   * `StoreProjectFullError`. An expired entry counts as missing. Must run in
   * a transaction.
   */
  applyWrites(
    tx: DbExecutor,
    batch: StoreWriteBatch,
  ): Promise<StoreWriteOutcome>;
  /** Live (unexpired at `now`) entry count and bytes for one project. */
  usageByProject(
    projectId: UuidV7,
    now: Date,
    dbExecutor?: DbExecutor,
  ): Promise<StoreUsage>;
  /** Each namespace with live entries at `now`, in byte order, with its counts. */
  listNamespaces(
    projectId: UuidV7,
    now: Date,
    dbExecutor?: DbExecutor,
  ): Promise<StoreNamespaceUsage[]>;
  /**
   * Deletes up to `limit` entries expired at `now` and returns the bytes it
   * freed, per owning org.
   */
  deleteExpired(
    now: Date,
    limit: number,
    dbExecutor?: DbExecutor,
  ): Promise<StoreBytesFreed[]>;
};
