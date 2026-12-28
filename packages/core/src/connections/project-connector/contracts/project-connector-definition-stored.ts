import { z } from "zod";
import { createStoredReader } from "@scarn/core/lib/db/stored-json";

/**
 * Read-side schemas for `project_connectors.definition`, one per
 * `schema_version`. The definition is what push sent for a project
 * connector (ADR 0041): its id, label, description, options and, when set,
 * its backend (with `Env.*` values in their serialized form), sign-in
 * methods and health checks, without its tool catalog. Options, choices,
 * sign-in methods, their fields and health checks are lists in authored
 * order, each entry carrying its key, since `jsonb` doesn't keep object key
 * order.
 *
 * Structural only: the rules `connectorConfigProblems` applies at push are
 * not re-applied, so tightening one never makes a stored connector
 * unreadable. A backend and a health check keep keys this schema doesn't
 * name (timeouts, protocol, operation parameters), since the relay and the
 * worker read the backend as pushed. Each version's shape is frozen here.
 *
 * A breaking change to the stored shape adds a new version, a stored schema
 * for it, a `vN → vN+1` converter and a fixture under
 * `tests/connections/project-connector/fixtures/`. See
 * `docs/persistence/json-columns.md`.
 */

const storedEnvValueV1Schema = z.union([
  z.string(),
  z.looseObject({ kind: z.string() }),
]);
const storedEnvValuesV1Schema = z.record(z.string(), storedEnvValueV1Schema);

const storedBackendV1Schema = z.discriminatedUnion("type", [
  z.looseObject({
    type: z.literal("mcp-remote"),
    url: z.string(),
    headers: storedEnvValuesV1Schema.optional(),
  }),
  z.looseObject({
    type: z.literal("mcp-local"),
    command: z.array(z.string()),
    environment: storedEnvValuesV1Schema.optional(),
  }),
  z.looseObject({ type: z.literal("mcp-ref"), name: z.string() }),
  z.looseObject({
    type: z.literal("http-api"),
    baseUrl: z.string(),
    operations: z.array(z.looseObject({ name: z.string() })),
  }),
]);

const storedSignInMethodV1Schema = z.discriminatedUnion("type", [
  z.object({
    id: z.string(),
    type: z.literal("oauth"),
    label: z.string().optional(),
    scopes: z.array(z.string()).optional(),
    client: z
      .object({ id: z.string(), redirectUri: z.string().optional() })
      .optional(),
  }),
  z.object({
    id: z.string(),
    type: z.literal("apiKey"),
    label: z.string(),
    fields: z.array(
      z.object({ name: z.string(), label: z.string(), env: z.string() }),
    ),
    headers: z.record(z.string(), z.string()),
  }),
]);

const storedProjectConnectorDefinitionV1Schema = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string(),
  options: z.array(
    z.object({
      name: z.string(),
      label: z.string(),
      env: z.string().optional(),
      default: z.string(),
      choices: z.array(z.object({ value: z.string(), label: z.string() })),
    }),
  ),
  backend: storedBackendV1Schema.optional(),
  auth: z.array(storedSignInMethodV1Schema).optional(),
  healthChecks: z
    .array(z.looseObject({ name: z.string(), tool: z.string() }))
    .optional(),
});

/** A stored project connector definition in the current shape. */
export type StoredProjectConnectorDefinition = z.output<
  typeof storedProjectConnectorDefinitionV1Schema
>;

export const CURRENT_PROJECT_CONNECTOR_SCHEMA_VERSION = 1;

/** The JSON column of a `project_connectors` row, as read. */
export type StoredProjectConnectorColumns = { definition: unknown };

/** Reads a stored definition at `schemaVersion` into the current shape. */
export const readStoredProjectConnectorDefinition = createStoredReader<
  StoredProjectConnectorColumns,
  StoredProjectConnectorDefinition,
  1
>({
  current: CURRENT_PROJECT_CONNECTOR_SCHEMA_VERSION,
  byVersion: {
    1: (columns) =>
      storedProjectConnectorDefinitionV1Schema.safeParse(columns.definition),
  },
});
