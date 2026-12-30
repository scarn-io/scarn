/**
 * A fake `context.store` for unit-testing a code step's `fn` without a Scarn
 * run. `createFakeStore(features)` takes the step's own features, so it has
 * the same namespaces and methods the step's context has, and keeps entries
 * in memory.
 *
 * It follows the server's rules: a call needs a grant on its namespace
 * (`STORE_GRANT_MISSING`); every write gets the next version; `ifVersion` 0
 * means "only if missing", any other number "only if still at it"
 * (`STORE_VERSION_CONFLICT`); `apply` checks every write (key, TTL, 64 KiB
 * value size, credential prefixes, a key in both `set` and `delete`, at
 * most 100 writes) and writes all of them or none, throwing one
 * `StoreError` listing each failing key; an entry past its TTL reads as
 * missing. The clock is `options.now`, so a test can move time forward.
 */
import { GRANT } from "../brands";
import type {
  StepBridgeStoreApplyRequest,
  StepBridgeStoreEntry,
  StoreWriteFailure,
} from "../contracts/step-bridge";
import {
  buildStoreClient,
  type StoreClient,
  type StoreValue,
} from "./code-step-store-client";
import type {
  CodeStepFeature,
  FeatureGrants,
  Grant,
  StoreGrant,
} from "./step-features";
import { StoreError } from "./store-errors";
import {
  isStoreKey,
  isValidStoreTtlSeconds,
  STORE_ERROR_CODES,
  STORE_LIST_PAGE_SIZE,
  STORE_MAX_WRITES_PER_APPLY,
  STORE_VALUE_MAX_BYTES,
  storeValueLooksLikeSecret,
  storeValueSizeBytes,
} from "./store-limits";

/** An entry the fake store holds, live or expired. */
export type FakeStoreEntry = {
  readonly namespace: string;
  readonly key: string;
  readonly value: StoreValue;
  readonly version: number;
  readonly expiresAt: string | null;
  readonly updatedAt: string;
};

export type FakeStoreOptions = {
  /** Entries the project already has, at version 1, written without any grant check. */
  readonly entries?: readonly {
    readonly namespace: string;
    readonly key: string;
    readonly value: StoreValue;
    readonly version?: number;
    readonly ttlSeconds?: number;
  }[];
  /** The clock; defaults to the real time. */
  readonly now?: () => Date;
};

/** The fake client, plus the store's live entries to assert on. */
export type FakeStore<TGrants extends Grant> = StoreClient<TGrants> & {
  /** The live entries, by namespace then key. */
  readonly entries: () => FakeStoreEntry[];
};

const storeKey = (namespace: string, key: string) => `${namespace}\u0000${key}`;

function refuseWrites(failures: StoreWriteFailure[]): StoreError {
  const codes = [...new Set(failures.map((failure) => failure.code))];
  const code =
    codes.length === 1 && codes[0] !== undefined
      ? codes[0]
      : STORE_ERROR_CODES.writesRefused;
  return new StoreError(
    `store.apply was refused: Nothing was written. ${failures.map((failure) => `${JSON.stringify(failure.key)}: ${failure.code}`).join("; ")}`,
    code,
    { failures },
  );
}

const valueRefusal = (value: StoreValue): string | null => {
  if (storeValueSizeBytes(value) > STORE_VALUE_MAX_BYTES) {
    return STORE_ERROR_CODES.valueTooLarge;
  }
  return storeValueLooksLikeSecret(value)
    ? STORE_ERROR_CODES.valueLooksLikeSecret
    : null;
};

/**
 * A fake `context.store` for a code step with `features`, for unit tests:
 * `fn(input, { artifactsDir, fail: failStep, run: createFakeRun(), store: createFakeStore(step features) })`.
 */
export function createFakeStore<
  const TFeatures extends readonly CodeStepFeature[],
>(
  features: TFeatures,
  options: FakeStoreOptions = {},
): FakeStore<FeatureGrants<TFeatures>> {
  const grants = features.flatMap((feature) =>
    feature[GRANT] ? [feature[GRANT]] : [],
  );
  const storeGrants = grants.filter(
    (grant): grant is StoreGrant => grant.resource === "store",
  );
  const now = options.now ?? (() => new Date());
  const entries = new Map<string, FakeStoreEntry>();

  const live = (namespace: string, key: string): FakeStoreEntry | undefined => {
    const entry = entries.get(storeKey(namespace, key));
    if (entry === undefined) return undefined;
    if (entry.expiresAt !== null && Date.parse(entry.expiresAt) <= now().getTime()) {
      return undefined;
    }
    return entry;
  };

  const requireGrant = (
    method: string,
    namespace: string,
    action: StoreGrant["action"],
  ) => {
    const covered = storeGrants.some(
      (grant) =>
        grant.namespace === namespace &&
        (grant.action === action || grant.action === "write"),
    );
    if (!covered) {
      throw new StoreError(
        `store.${method} was refused: this step has no ${action} grant on store namespace ${JSON.stringify(namespace)}`,
        STORE_ERROR_CODES.grantMissing,
      );
    }
  };

  const toBridgeEntry = (entry: FakeStoreEntry): StepBridgeStoreEntry => ({
    key: entry.key,
    value: entry.value,
    version: entry.version,
    expiresAt: entry.expiresAt,
    updatedAt: entry.updatedAt,
  });

  for (const seed of options.entries ?? []) {
    const at = now();
    entries.set(storeKey(seed.namespace, seed.key), {
      namespace: seed.namespace,
      key: seed.key,
      value: seed.value,
      version: seed.version ?? 1,
      expiresAt:
        seed.ttlSeconds === undefined
          ? null
          : new Date(at.getTime() + seed.ttlSeconds * 1000).toISOString(),
      updatedAt: at.toISOString(),
    });
  }

  const apply = ({
    namespace,
    set = {},
    delete: deletes = {},
  }: StepBridgeStoreApplyRequest) => {
    requireGrant("apply", namespace, "write");
    const writeCount = Object.keys(set).length + Object.keys(deletes).length;
    if (writeCount > STORE_MAX_WRITES_PER_APPLY) {
      throw new StoreError(
        `store.apply was refused: one call may make at most ${String(STORE_MAX_WRITES_PER_APPLY)} writes; this one makes ${String(writeCount)}`,
        STORE_ERROR_CODES.tooManyWrites,
        { limit: STORE_MAX_WRITES_PER_APPLY },
      );
    }
    const failures: StoreWriteFailure[] = [];
    const conflicts = (key: string, ifVersion: number | undefined) => {
      if (ifVersion === undefined) return false;
      const version = live(namespace, key)?.version ?? null;
      return ifVersion === 0 ? version !== null : version !== ifVersion;
    };
    for (const [key, write] of Object.entries(set)) {
      const code = !isStoreKey(key)
        ? STORE_ERROR_CODES.keyInvalid
        : key in deletes
          ? STORE_ERROR_CODES.duplicateKey
          : write.ttlSeconds !== undefined &&
              !isValidStoreTtlSeconds(write.ttlSeconds)
            ? STORE_ERROR_CODES.ttlInvalid
            : (valueRefusal(write.value) ??
              (conflicts(key, write.ifVersion)
                ? STORE_ERROR_CODES.versionConflict
                : null));
      if (code !== null) failures.push({ key, code });
    }
    for (const [key, write] of Object.entries(deletes)) {
      if (key in set) continue;
      const code = !isStoreKey(key)
        ? STORE_ERROR_CODES.keyInvalid
        : conflicts(key, write.ifVersion)
          ? STORE_ERROR_CODES.versionConflict
          : null;
      if (code !== null) failures.push({ key, code });
    }
    if (failures.length > 0) throw refuseWrites(failures);

    const at = now();
    for (const key of Object.keys(deletes)) {
      entries.delete(storeKey(namespace, key));
    }
    const written = Object.entries(set)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, write]) => {
        const previous = entries.get(storeKey(namespace, key));
        const entry: FakeStoreEntry = {
          namespace,
          key,
          value: write.value,
          version: (previous?.version ?? 0) + 1,
          expiresAt:
            write.ttlSeconds === undefined
              ? null
              : new Date(at.getTime() + write.ttlSeconds * 1000).toISOString(),
          updatedAt: at.toISOString(),
        };
        entries.set(storeKey(namespace, key), entry);
        return toBridgeEntry(entry);
      });
    return { written, deleted: Object.keys(deletes) };
  };

  const liveEntries = () =>
    [...entries.values()]
      .filter((entry) => live(entry.namespace, entry.key) !== undefined)
      .sort((left, right) =>
        left.namespace === right.namespace
          ? left.key < right.key
            ? -1
            : 1
          : left.namespace < right.namespace
            ? -1
            : 1,
      );

  const client = buildStoreClient(grants as FeatureGrants<TFeatures>[], {
    get: ({ namespace, key }) => {
      requireGrant("get", namespace, "read");
      const entry = live(namespace, key);
      return { entry: entry === undefined ? null : toBridgeEntry(entry) };
    },
    list: ({ namespace, prefix, after, limit }) => {
      requireGrant("list", namespace, "read");
      const pageSize = limit ?? STORE_LIST_PAGE_SIZE;
      const matching = liveEntries().filter(
        (entry) =>
          entry.namespace === namespace &&
          entry.key.startsWith(prefix ?? "") &&
          (after === undefined || entry.key > after),
      );
      const items = matching.slice(0, pageSize);
      return {
        items: items.map(toBridgeEntry),
        nextAfter:
          matching.length > pageSize ? (items.at(-1)?.key ?? null) : null,
      };
    },
    apply,
  });

  const store: FakeStore<FeatureGrants<TFeatures>> = {
    ...client,
    entries: liveEntries,
  };
  Object.freeze(store);
  return store;
}
