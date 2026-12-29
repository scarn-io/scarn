import { createStoredReader } from "@scarn/core/lib/db/stored-json";
import type { JsonSchemaObject } from "@scarn/shared-core/pipelines";
import { z } from "zod";

/**
 * Read-side schemas for `environment_versions.content_json`, one per
 * `schema_version`. Structural only: unknown keys are stripped and write-time
 * rules are not re-applied, so tightening a write rule never makes a stored
 * version unreadable. A breaking change to the stored shape adds a new
 * version, a stored schema for it, a `vN → vN+1` converter and a fixture
 * under `tests/pipeline-definitions/environment/fixtures/`.
 *
 * - v1 could turn on catalog connectors by id (`connectors`).
 * - v2 has no `connectors`: a step mounts a connector's handle from
 *   `@scarn/sdk/connectors` in its `connectors` instead. A v1 row reads as v2
 *   without them (upgraded on read, never rewritten); the row mapper logs a
 *   warning naming the import that replaces them
 *   (`readDroppedEnvironmentConnectorIds`).
 * - v2 later gained an optional `inputsSchemaJson`, the JSON Schema of the
 *   environment's inputs (no version bump: rows without it read as before).
 *   The reader checks it is a flat object of string properties
 *   (`storedInputsSchemaProblem`), since the worker can render nothing else
 *   into environment variables.
 */

/**
 * Managed runtime ids as stored, frozen here: retiring an id from
 * `@scarn/shared-core/environment` must not make old rows unreadable.
 */
export const storedManagedRuntimeIdSchema = z.enum(["bun1", "node24"]);

const storedEnvVarAppliesSchema = z
  .enum(["agent", "setup", "both"])
  .default("agent");

/**
 * Read-side env vars (`vars`, `envJson`), frozen here. Structural only:
 * unknown keys are stripped and write-time rules (reserved names, caps,
 * secret rules) are not re-applied. `applies` reads as `agent` when absent,
 * the behavior before it existed.
 */
export const storedEnvVarsSchema = z.array(
  z.discriminatedUnion("source", [
    z.object({
      name: z.string(),
      source: z.literal("value"),
      value: z.string(),
      secret: z.boolean(),
      applies: storedEnvVarAppliesSchema,
    }),
    z.object({
      name: z.string(),
      source: z.literal("inherit"),
      from: z.string(),
      secret: z.boolean(),
      optional: z.boolean(),
      default: z.string().optional(),
      mcp: z.string().optional(),
      applies: storedEnvVarAppliesSchema,
    }),
    z.object({
      name: z.string(),
      source: z.literal("secret"),
      secretName: z.string(),
      applies: storedEnvVarAppliesSchema,
    }),
  ]),
);

/**
 * Read-side counterpart of the written runtime: structural only, so
 * tightening a write rule never makes a stored row unreadable.
 */
export const storedEnvironmentRuntimeSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("devcontainer"),
    config: z.string().optional(),
  }),
  z.object({ kind: z.literal("managed"), id: storedManagedRuntimeIdSchema }),
  z.object({ kind: z.literal("host") }),
  z.object({ kind: z.literal("image"), ref: z.string() }),
]);

export const storedEnvironmentFieldsSchema = z.object({
  runtime: storedEnvironmentRuntimeSchema.optional(),
  vars: storedEnvVarsSchema.optional(),
});

/** A JSON Schema object, kept as stored. */
const storedJsonSchemaObjectSchema = z.record(
  z.string(),
  z.json(),
) as unknown as z.ZodType<JsonSchemaObject>;

/** Read-side shape of a named environment's content, as stored today. */
export const storedEnvironmentContentSchema =
  storedEnvironmentFieldsSchema.extend({
    description: z.string().optional(),
    inputsSchemaJson: storedJsonSchemaObjectSchema.optional(),
  });

export type StoredEnvironmentContent = z.output<
  typeof storedEnvironmentContentSchema
>;

/** Frozen v1 shape: the v2 fields plus the connector ids it turned on. */
export const storedEnvironmentContentV1Schema = z.object({
  description: z.string().optional(),
  runtime: storedEnvironmentRuntimeSchema.optional(),
  vars: storedEnvVarsSchema.optional(),
  connectors: z.array(z.string()).optional(),
});

export type EnvironmentContentV1 = z.output<
  typeof storedEnvironmentContentV1Schema
>;

const isRecord = (
  // eslint-disable-next-line local/no-unknown-parameter-type -- any JSON value
  value: unknown,
): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Why a stored `inputsSchemaJson` is not a flat object of string
 * properties, or `undefined` when it is. Structural only and frozen here:
 * the write schema's keyword and input-name rules are not re-applied.
 */
const storedInputsSchemaProblem = (
  // eslint-disable-next-line local/no-unknown-parameter-type -- any JSON value
  schema: unknown,
): string | undefined => {
  if (!isRecord(schema) || schema["type"] !== "object") {
    return 'must be a JSON Schema of type "object"';
  }
  const additional = schema["additionalProperties"];
  if (additional !== undefined && additional !== false) {
    return "additionalProperties must be false";
  }
  const properties = schema["properties"] ?? {};
  if (!isRecord(properties)) return "properties must be an object";
  for (const [name, field] of Object.entries(properties)) {
    if (!isRecord(field) || field["type"] !== "string") {
      return `input "${name}" must have type "string"`;
    }
  }
  const required = schema["required"];
  if (
    required !== undefined &&
    (!Array.isArray(required) ||
      required.some((entry) => typeof entry !== "string"))
  ) {
    return "required must be an array of input names";
  }
  return undefined;
};

export const storedEnvironmentContentV2Schema =
  storedEnvironmentContentSchema.superRefine((content, context) => {
    if (content.inputsSchemaJson === undefined) return;
    const problem = storedInputsSchemaProblem(content.inputsSchemaJson);
    if (problem !== undefined) {
      context.addIssue({
        code: "custom",
        path: ["inputsSchemaJson"],
        message: problem,
      });
    }
  });

/** Drops the connectors v1 content turned on; nothing turns them on any more. */
export const convertEnvironmentContentV1ToV2 = (
  content: EnvironmentContentV1,
): StoredEnvironmentContent => {
  const converted = { ...content };
  delete converted.connectors;
  return converted;
};

export const CURRENT_ENVIRONMENT_CONTENT_SCHEMA_VERSION = 2;

/**
 * The schema version mixed into `content_hash`. It stays 1: v2 only removed
 * `connectors`, so content without them hashes as it did and republishing
 * an unchanged environment does not create a new version.
 */
export const ENVIRONMENT_CONTENT_HASH_SCHEMA_VERSION = 1;

/** The JSON column of an `environment_versions` row, as read. */
export type StoredEnvironmentVersionColumns = { contentJson: unknown };

/**
 * Reads a version's `content_json` at `schemaVersion` into the current
 * shape, or explains why it is unreadable.
 */
export const readStoredEnvironmentContent = createStoredReader<
  StoredEnvironmentVersionColumns,
  StoredEnvironmentContent,
  1 | 2
>({
  current: CURRENT_ENVIRONMENT_CONTENT_SCHEMA_VERSION,
  byVersion: {
    1: (columns) =>
      storedEnvironmentContentV1Schema
        .transform(convertEnvironmentContentV1ToV2)
        .safeParse(columns.contentJson),
    2: (columns) =>
      storedEnvironmentContentV2Schema.safeParse(columns.contentJson),
  },
});

const storedConnectorIdsSchema = z.object({
  connectors: z.array(z.string()).optional().catch(undefined),
});

/**
 * The connector ids a v1 row turned on, which reading it drops; `[]` for
 * any other version or a row without them.
 */
export const readDroppedEnvironmentConnectorIds = (
  schemaVersion: number,
  columns: StoredEnvironmentVersionColumns,
): string[] => {
  if (schemaVersion !== 1) return [];
  const parsed = storedConnectorIdsSchema.safeParse(columns.contentJson);
  return parsed.success ? (parsed.data.connectors ?? []) : [];
};
