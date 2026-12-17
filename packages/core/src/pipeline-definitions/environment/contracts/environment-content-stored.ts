import {
  storedEnvironmentContentSchema,
  storedEnvironmentRuntimeSchema,
  type EnvironmentContent,
} from "@scarn/core/common/contracts/environment";
import { storedEnvVarsSchema } from "@scarn/core/common/contracts/env-vars";
import { createStoredReader } from "@scarn/core/lib/db/stored-json";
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
 *   `@scarn/sdk/connectors` in its `mcps` instead. A v1 row reads as v2
 *   without them (upgraded on read, never rewritten); the row mapper logs a
 *   warning naming the import that replaces them
 *   (`readDroppedEnvironmentConnectorIds`).
 */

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

export const storedEnvironmentContentV2Schema = storedEnvironmentContentSchema;

/** Drops the connectors v1 content turned on; nothing turns them on any more. */
export const convertEnvironmentContentV1ToV2 = (
  content: EnvironmentContentV1,
): EnvironmentContent => {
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
  EnvironmentContent,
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
