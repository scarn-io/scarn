import {
  anyJsonValueSchema,
  type AnyJsonValue,
} from "@scarn/core/common/contracts/json";
import { createTolerantReader } from "@scarn/core/lib/db/stored-json";

/**
 * Read-side schema for `project_store_entries.value_json`. Tolerant, not
 * versioned: the value is user-owned and opaque. Scarn never reads its
 * structure, so any JSON value reads; steps parse what they read themselves.
 *
 * Structural only and frozen here. See `docs/persistence/json-columns.md`.
 */
export const readStoredStoreEntryValue =
  createTolerantReader<AnyJsonValue>(anyJsonValueSchema);
