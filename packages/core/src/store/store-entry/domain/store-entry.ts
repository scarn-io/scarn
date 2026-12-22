import type { AnyJsonValue } from "@scarn/core/common/contracts/json";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { CoreError, CoreValidationError } from "@scarn/core/lib/errors";

/**
 * A project's store entry: `(project, namespace, key) → JSON value`, with a
 * version that goes up on every write, who wrote it last and an optional
 * expiry. Scarn never reads the value's structure. See
 * `docs/adr/0036-project-store.md`.
 */

/** Largest serialized (UTF-8 JSON) value one entry may hold. */
export const STORE_VALUE_MAX_BYTES = 64 * 1024;
/** Most sets and deletes one `apply` may carry. */
export const STORE_MAX_WRITES_PER_APPLY = 100;
/** Most store calls (get, list, apply) one Task run attempt may make. */
export const STORE_RUN_CALL_LIMIT = 1000;
/** Most entries one list page returns. */
export const STORE_LIST_PAGE_SIZE = 100;
export const STORE_TTL_MIN_SECONDS = 60;
export const STORE_TTL_MAX_SECONDS = 90 * 24 * 60 * 60;

export const STORE_NAMESPACE_MAX_LENGTH = 100;
export const STORE_KEY_MAX_LENGTH = 200;

/** Credential prefixes a stored string may not start with. */
export const STORE_SECRET_PREFIXES = [
  "ghp_",
  "github_pat_",
  "gho_",
  "xox",
  "sk-",
  "AKIA",
  "ATATT",
] as const;

export const STORE_ERROR_CODES = {
  namespaceInvalid: "STORE_NAMESPACE_INVALID",
  keyInvalid: "STORE_KEY_INVALID",
  ttlInvalid: "STORE_TTL_INVALID",
  valueTooLarge: "STORE_VALUE_TOO_LARGE",
  valueLooksLikeSecret: "STORE_VALUE_LOOKS_LIKE_SECRET",
  tooManyWrites: "STORE_TOO_MANY_WRITES",
  duplicateKey: "STORE_DUPLICATE_KEY",
  versionConflict: "STORE_VERSION_CONFLICT",
  projectFull: "STORE_PROJECT_FULL",
  runCallLimit: "STORE_RUN_CALL_LIMIT",
  grantMissing: "STORE_GRANT_MISSING",
  writesRefused: "STORE_WRITES_REFUSED",
} as const;

/** A refusal one write in a batch can get. */
export type StoreWriteRefusalCode =
  | typeof STORE_ERROR_CODES.keyInvalid
  | typeof STORE_ERROR_CODES.ttlInvalid
  | typeof STORE_ERROR_CODES.valueTooLarge
  | typeof STORE_ERROR_CODES.valueLooksLikeSecret
  | typeof STORE_ERROR_CODES.duplicateKey
  | typeof STORE_ERROR_CODES.versionConflict;

export type StoreWriteRefusal = { key: string; code: StoreWriteRefusalCode };

export type StoreNamespace = string & { readonly __brand: "storeNamespace" };
export type StoreKey = string & { readonly __brand: "storeKey" };

const NAMESPACE_PATTERN = /^[a-z0-9._:-]+$/;
const NON_PRINTABLE_PATTERN = /[\p{Cc}\p{Cs}]/u;

export const isStoreNamespace = (value: string): value is StoreNamespace =>
  value.length >= 1 &&
  value.length <= STORE_NAMESPACE_MAX_LENGTH &&
  NAMESPACE_PATTERN.test(value);

/** A key is 1–200 characters of printable text (no control characters). */
export const isStoreKey = (value: string): value is StoreKey => {
  const length = Array.from(value).length;
  return (
    length >= 1 &&
    length <= STORE_KEY_MAX_LENGTH &&
    !NON_PRINTABLE_PATTERN.test(value)
  );
};

export const parseStoreNamespace = (value: string): StoreNamespace => {
  if (!isStoreNamespace(value)) {
    throw new CoreValidationError(
      `Store namespace must be 1–${String(STORE_NAMESPACE_MAX_LENGTH)} characters of a-z, 0-9, '.', '_', ':' or '-': ${JSON.stringify(value)}`,
      STORE_ERROR_CODES.namespaceInvalid,
    );
  }
  return value;
};

export const parseStoreKey = (value: string): StoreKey => {
  if (!isStoreKey(value)) {
    throw new CoreValidationError(
      `Store key must be 1–${String(STORE_KEY_MAX_LENGTH)} printable characters`,
      STORE_ERROR_CODES.keyInvalid,
    );
  }
  return value;
};

const utf8 = new TextEncoder();

/** The value's size as stored: its UTF-8 JSON serialization, in bytes. */
export const storeValueSizeBytes = (value: AnyJsonValue): number =>
  utf8.encode(JSON.stringify(value)).byteLength;

const startsWithSecretPrefix = (text: string): boolean =>
  STORE_SECRET_PREFIXES.some((prefix) => text.startsWith(prefix));

/** True when any string in the value, object keys included, starts with a known credential prefix. */
export const storeValueLooksLikeSecret = (value: AnyJsonValue): boolean => {
  if (typeof value === "string") {
    return startsWithSecretPrefix(value);
  }
  if (Array.isArray(value)) {
    return value.some(storeValueLooksLikeSecret);
  }
  if (value !== null && typeof value === "object") {
    return Object.entries(value).some(
      ([key, nested]) =>
        startsWithSecretPrefix(key) || storeValueLooksLikeSecret(nested),
    );
  }
  return false;
};

export const isValidStoreTtlSeconds = (ttlSeconds: number): boolean =>
  Number.isInteger(ttlSeconds) &&
  ttlSeconds >= STORE_TTL_MIN_SECONDS &&
  ttlSeconds <= STORE_TTL_MAX_SECONDS;

/** Why a value can't be stored, or null when it can. */
export const storeValueRefusal = (
  value: AnyJsonValue,
):
  | typeof STORE_ERROR_CODES.valueTooLarge
  | typeof STORE_ERROR_CODES.valueLooksLikeSecret
  | null => {
  if (storeValueSizeBytes(value) > STORE_VALUE_MAX_BYTES) {
    return STORE_ERROR_CODES.valueTooLarge;
  }
  if (storeValueLooksLikeSecret(value)) {
    return STORE_ERROR_CODES.valueLooksLikeSecret;
  }
  return null;
};

/**
 * One or more writes in a batch were refused, so none was made. `refusals`
 * lists each failing key with its code. The error's own code is the
 * refusals' code when they all share one, `STORE_WRITES_REFUSED` otherwise.
 */
export class StoreWritesRefusedError extends CoreError {
  readonly refusals: readonly StoreWriteRefusal[];

  constructor(refusals: readonly StoreWriteRefusal[]) {
    const codes = [...new Set(refusals.map((refusal) => refusal.code))];
    const code =
      codes.length === 1 && codes[0] !== undefined
        ? codes[0]
        : STORE_ERROR_CODES.writesRefused;
    const shown = refusals
      .slice(0, 10)
      .map((refusal) => `${JSON.stringify(refusal.key)}: ${refusal.code}`)
      .join("; ");
    const more =
      refusals.length > 10 ? `; and ${String(refusals.length - 10)} more` : "";
    super({
      code,
      message: `Nothing was written. ${shown}${more}`,
      status: code === STORE_ERROR_CODES.versionConflict ? 409 : 422,
      meta: { refusals },
    });
    this.refusals = refusals;
  }
}

/** The batch would take the project past its entry cap. */
export class StoreProjectFullError extends CoreError {
  constructor(current: number, limit: number) {
    super({
      code: STORE_ERROR_CODES.projectFull,
      message: `The project's store is full: it holds ${String(current)} of ${String(limit)} entries`,
      status: 409,
      meta: { current, limit },
    });
  }
}

/** The run has made as many store calls as one attempt may. */
export class StoreRunCallLimitError extends CoreError {
  constructor(limit: number) {
    super({
      code: STORE_ERROR_CODES.runCallLimit,
      message: `This run has made its ${String(limit)} store calls; a run may make at most ${String(limit)} per attempt`,
      status: 429,
      meta: { limit },
    });
  }
}

export type StoreEntryProps = {
  id: UuidV7;
  projectId: UuidV7;
  namespace: StoreNamespace;
  key: StoreKey;
  value: AnyJsonValue;
  version: number;
  sizeBytes: number;
  expiresAt: Date | null;
  updatedByUserId: UuidV7 | null;
  updatedByTaskRunId: UuidV7 | null;
  createdAt: Date;
  updatedAt: Date;
};

export class StoreEntryEntity {
  readonly id: UuidV7;
  readonly projectId: UuidV7;
  readonly namespace: StoreNamespace;
  readonly key: StoreKey;
  readonly value: AnyJsonValue;
  readonly version: number;
  readonly sizeBytes: number;
  readonly expiresAt: Date | null;
  readonly updatedByUserId: UuidV7 | null;
  readonly updatedByTaskRunId: UuidV7 | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;

  private constructor(props: StoreEntryProps) {
    this.id = props.id;
    this.projectId = props.projectId;
    this.namespace = props.namespace;
    this.key = props.key;
    this.value = props.value;
    this.version = props.version;
    this.sizeBytes = props.sizeBytes;
    this.expiresAt = props.expiresAt;
    this.updatedByUserId = props.updatedByUserId;
    this.updatedByTaskRunId = props.updatedByTaskRunId;
    this.createdAt = props.createdAt;
    this.updatedAt = props.updatedAt;
  }

  static rehydrate(props: StoreEntryProps): StoreEntryEntity {
    return new StoreEntryEntity(props);
  }

  /** An expired entry reads as missing. */
  isExpiredAt(now: Date): boolean {
    return this.expiresAt !== null && this.expiresAt.getTime() <= now.getTime();
  }
}
