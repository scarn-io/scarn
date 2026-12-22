/**
 * The project store's limits and checks, as `context.store` and
 * `createFakeStore` apply them before a call leaves the step. They copy the
 * server's (`@scarn/core` `store-entry.ts`, ADR 0036), which stays the
 * authority; a core test keeps the two equal.
 */
export const STORE_VALUE_MAX_BYTES = 64 * 1024;
export const STORE_MAX_WRITES_PER_APPLY = 100;
export const STORE_RUN_CALL_LIMIT = 1000;
export const STORE_LIST_PAGE_SIZE = 100;
export const STORE_TTL_MIN_SECONDS = 60;
export const STORE_TTL_MAX_SECONDS = 90 * 24 * 60 * 60;
export const STORE_NAMESPACE_MAX_LENGTH = 100;
export const STORE_KEY_MAX_LENGTH = 200;
export const STORE_SECRET_PREFIXES = [
  "ghp_",
  "github_pat_",
  "gho_",
  "xox",
  "sk-",
  "AKIA",
  "ATATT",
] as const;

/** The codes a store call can fail with, as the API sends them. */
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

const NAMESPACE_PATTERN = /^[a-z0-9._:-]+$/;
const NON_PRINTABLE_PATTERN = /[\p{Cc}\p{Cs}]/u;

export const isStoreNamespace = (value: string): boolean =>
  value.length >= 1 &&
  value.length <= STORE_NAMESPACE_MAX_LENGTH &&
  NAMESPACE_PATTERN.test(value);

/** A key is 1–200 characters of printable text (no control characters). */
export const isStoreKey = (value: string): boolean => {
  const length = Array.from(value).length;
  return (
    length >= 1 &&
    length <= STORE_KEY_MAX_LENGTH &&
    !NON_PRINTABLE_PATTERN.test(value)
  );
};

export const isValidStoreTtlSeconds = (ttlSeconds: number): boolean =>
  Number.isInteger(ttlSeconds) &&
  ttlSeconds >= STORE_TTL_MIN_SECONDS &&
  ttlSeconds <= STORE_TTL_MAX_SECONDS;

const utf8 = new TextEncoder();

/** The value's size as stored: its UTF-8 JSON serialization, in bytes. */
// eslint-disable-next-line local/no-unknown-parameter-type -- any JSON value
export const storeValueSizeBytes = (value: unknown): number =>
  utf8.encode(JSON.stringify(value)).byteLength;

const startsWithSecretPrefix = (text: string): boolean =>
  STORE_SECRET_PREFIXES.some((prefix) => text.startsWith(prefix));

/** True when any string in the value, object keys included, starts with a credential prefix. */
// eslint-disable-next-line local/no-unknown-parameter-type -- any JSON value
export const storeValueLooksLikeSecret = (value: unknown): boolean => {
  if (typeof value === "string") return startsWithSecretPrefix(value);
  if (Array.isArray(value)) return value.some(storeValueLooksLikeSecret);
  if (value !== null && typeof value === "object") {
    return Object.entries(value).some(
      ([key, nested]) =>
        startsWithSecretPrefix(key) || storeValueLooksLikeSecret(nested),
    );
  }
  return false;
};
