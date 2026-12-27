import { z } from "zod";
import { createStoredReader } from "@scarn/core/lib/db/stored-json";
import type { HttpOperation } from "@scarn/sdk/connectors";
import type { JsonSchema } from "@scarn/sdk/contracts/pipeline-document";
import type {
  HttpConnectionDefinition,
  HttpConnectionOAuth,
} from "../domain/http-connection-definition";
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
 * - `http_definition` (v4): an HTTP connection's `{ baseUrl, operations,
 *   requestTool, readOnly, authQuery? }`; null for an MCP connection.
 *   `authQuery` (optional) holds the key's query-string templates; `oauth`
 *   (optional, added without a version bump since it is additive) holds an
 *   OAuth connection's `{ authorizationUrl, tokenUrl, revocationUrl?,
 *   scopes, authorizeParams?, client: { clientId, clientSecret: { project }
 *   } }`. v1 to v3 rows
 *   predate HTTP connections: they are MCP rows and read as null. The
 *   operation shape is copied from the SDK and frozen; write rules
 *   (`httpOperationsProblems`) are not applied again.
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

const STORED_HTTP_OPERATION_METHODS_V4 = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
] as const;

const storedJsonSchemaV4Schema = z.union([
  z.boolean(),
  z.record(z.string(), z.json()),
]) as unknown as z.ZodType<JsonSchema>;

const storedHttpParamsV4Schema = z.record(z.string(), storedJsonSchemaV4Schema);

export const storedHttpOperationV4Schema = z.object({
  name: z.string(),
  description: z.string(),
  method: z.enum(STORED_HTTP_OPERATION_METHODS_V4),
  path: z.string(),
  params: z
    .object({
      path: storedHttpParamsV4Schema.optional(),
      query: storedHttpParamsV4Schema.optional(),
      header: storedHttpParamsV4Schema.optional(),
      required: z.array(z.string()).optional(),
    })
    .optional(),
  body: z
    .object({
      contentType: z.literal("application/json"),
      schema: storedJsonSchemaV4Schema,
      required: z.boolean().optional(),
    })
    .optional(),
  readOnly: z.boolean().optional(),
  destructive: z.boolean().optional(),
}) satisfies z.ZodType<HttpOperation>;

export const storedHttpOAuthV4Schema = z.object({
  authorizationUrl: z.string(),
  tokenUrl: z.string(),
  revocationUrl: z.string().optional(),
  scopes: z.array(z.string()),
  authorizeParams: z.record(z.string(), z.string()).optional(),
  client: z.object({
    clientId: z.string(),
    clientSecret: storedManagedConnectionSecretRefV2Schema,
  }),
}) satisfies z.ZodType<HttpConnectionOAuth>;

export const storedHttpDefinitionV4Schema = z
  .object({
    baseUrl: z.string(),
    operations: z.array(storedHttpOperationV4Schema),
    requestTool: z.boolean(),
    readOnly: z.boolean(),
    authQuery: z.record(z.string(), z.string()).optional(),
    oauth: storedHttpOAuthV4Schema.optional(),
  })
  .nullable() satisfies z.ZodType<HttpConnectionDefinition | null>;

export const CURRENT_MANAGED_CONNECTION_SCHEMA_VERSION = 4;

/** The versioned JSON columns of a `managed_mcp_connections` row, as read. */
export type StoredManagedConnectionColumns = {
  optionChoices: unknown;
  keyFields?: unknown;
  keyHeaders?: unknown;
  httpDefinition?: unknown;
};

/** The versioned columns in their current shape. */
export type ManagedConnectionStoredColumns = {
  optionChoices: ManagedConnectionOptionChoices;
  keyFields: ManagedConnectionKeyFields | null;
  keyHeaders: ManagedConnectionKeyHeaders | null;
  httpDefinition: HttpConnectionDefinition | null;
};

const v1Schema = z
  .object({ optionChoices: storedManagedConnectionOptionChoicesV1Schema })
  .transform(({ optionChoices }): ManagedConnectionStoredColumns => ({
    optionChoices,
    keyFields: null,
    keyHeaders: null,
    httpDefinition: null,
  }));

const v2Schema = z
  .object({
    optionChoices: storedManagedConnectionOptionChoicesV1Schema,
    keyFields: storedManagedConnectionKeyFieldsV2Schema.default(null),
  })
  .transform((columns): ManagedConnectionStoredColumns => ({
    ...columns,
    keyHeaders: null,
    httpDefinition: null,
  }));

const v3Schema = z
  .object({
    optionChoices: storedManagedConnectionOptionChoicesV1Schema,
    keyFields: storedManagedConnectionKeyFieldsV2Schema.default(null),
    keyHeaders: storedManagedConnectionKeyHeadersV3Schema.default(null),
  })
  .transform((columns): ManagedConnectionStoredColumns => ({
    ...columns,
    httpDefinition: null,
  }));

const v4Schema = z.object({
  optionChoices: storedManagedConnectionOptionChoicesV1Schema,
  keyFields: storedManagedConnectionKeyFieldsV2Schema.default(null),
  keyHeaders: storedManagedConnectionKeyHeadersV3Schema.default(null),
  httpDefinition: storedHttpDefinitionV4Schema.default(null),
});

/** Reads a connection's versioned columns stored at `schemaVersion`. */
export const readStoredManagedConnectionColumns = createStoredReader<
  StoredManagedConnectionColumns,
  ManagedConnectionStoredColumns,
  1 | 2 | 3 | 4
>({
  current: CURRENT_MANAGED_CONNECTION_SCHEMA_VERSION,
  byVersion: {
    1: (columns) => v1Schema.safeParse(columns),
    2: (columns) => v2Schema.safeParse(columns),
    3: (columns) => v3Schema.safeParse(columns),
    4: (columns) => v4Schema.safeParse(columns),
  },
});
