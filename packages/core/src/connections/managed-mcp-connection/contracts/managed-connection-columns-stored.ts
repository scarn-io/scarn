import { z } from "zod";
import { createStoredReader } from "@scarn/core/lib/db/stored-json";
import type {
  ManagedConnectionKeyFields,
  ManagedConnectionKeyHeaders,
} from "../domain/managed-connection-key-fields";
import type { ManagedConnectionOptionChoices } from "../domain/managed-connection-server";

/**
 * Read-side schemas for the versioned JSON columns of
 * `managed_mcp_connections`, one per `schema_version`:
 *
 * - `option_choices`: the choice a connection made for each of its
 *   connector's options (option name → choice). Rows written before options
 *   existed are v1 with `{}`.
 * - `key_fields` (v2): a key connection's fields, each pointing at a secret
 *   (`{ project: NAME }`), never holding a value; null for an OAuth
 *   connection. v1 rows have no key fields and read as null.
 * - `key_headers` (v3): a custom key connection's header templates (header
 *   name → template with `{field}` placeholders); null for any other
 *   connection. v1 and v2 rows have none and read as null.
 *
 * Structural only: a choice the connector no longer lists, or a field its
 * method no longer has, still reads; the catalog decides what a stored
 * connection can still reach. The table's `discovery` column is a provider
 * cache read by its own tolerant reader.
 */

export const storedManagedConnectionOptionChoicesV1Schema = z.record(
  z.string(),
  z.string(),
);

export const storedManagedConnectionSecretRefV2Schema = z.object({
  project: z.string(),
});

export const storedManagedConnectionKeyFieldsV2Schema = z
  .record(z.string(), storedManagedConnectionSecretRefV2Schema)
  .nullable();

export const storedManagedConnectionKeyHeadersV3Schema = z
  .record(z.string(), z.string())
  .nullable();

export const CURRENT_MANAGED_CONNECTION_SCHEMA_VERSION = 3;

/** The versioned JSON columns of a `managed_mcp_connections` row, as read. */
export type StoredManagedConnectionColumns = {
  optionChoices: unknown;
  keyFields?: unknown;
  keyHeaders?: unknown;
};

/** The versioned columns in their current shape. */
export type ManagedConnectionStoredColumns = {
  optionChoices: ManagedConnectionOptionChoices;
  keyFields: ManagedConnectionKeyFields | null;
  keyHeaders: ManagedConnectionKeyHeaders | null;
};

const v1Schema = z
  .object({ optionChoices: storedManagedConnectionOptionChoicesV1Schema })
  .transform(({ optionChoices }): ManagedConnectionStoredColumns => ({
    optionChoices,
    keyFields: null,
    keyHeaders: null,
  }));

const v2Schema = z
  .object({
    optionChoices: storedManagedConnectionOptionChoicesV1Schema,
    keyFields: storedManagedConnectionKeyFieldsV2Schema.default(null),
  })
  .transform(
    (columns): ManagedConnectionStoredColumns => ({
      ...columns,
      keyHeaders: null,
    }),
  );

const v3Schema = z.object({
  optionChoices: storedManagedConnectionOptionChoicesV1Schema,
  keyFields: storedManagedConnectionKeyFieldsV2Schema.default(null),
  keyHeaders: storedManagedConnectionKeyHeadersV3Schema.default(null),
});

/** Reads a connection's versioned columns stored at `schemaVersion`. */
export const readStoredManagedConnectionColumns = createStoredReader<
  StoredManagedConnectionColumns,
  ManagedConnectionStoredColumns,
  1 | 2 | 3
>({
  current: CURRENT_MANAGED_CONNECTION_SCHEMA_VERSION,
  byVersion: {
    1: (columns) => v1Schema.safeParse(columns),
    2: (columns) => v2Schema.safeParse(columns),
    3: (columns) => v3Schema.safeParse(columns),
  },
});
