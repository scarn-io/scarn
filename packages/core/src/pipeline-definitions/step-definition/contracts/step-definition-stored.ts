import { z } from "zod";
import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import { createStoredReader } from "@scarn/core/lib/db/stored-json";
import type { SaveOutputsRule } from "@scarn/core/files/project-file/contracts/save-outputs-rules";
import type { Grant } from "@scarn/core/tasks/task/contracts/grants";
import type { RetryPolicyEntry } from "@scarn/core/tasks/task/contracts/retry-policy";
import type {
  StepConcurrency,
  StepDefinitionEntrypoint,
  StepDefinitionToolCall,
} from "./step-definition-terms";

/**
 * Read-side schemas for the JSON columns of `step_definitions`, one per
 * `schema_version`. The version covers all nine columns together:
 * `entrypoint_json`, `tool_call_json`, `input_schema_json`,
 * `result_schema_json`, `errors_json`, `retry_json`, `grants_json`,
 * `concurrency_json`, `concurrency_groups_json` (named group keys; a
 * missing one reads as none) and `save_outputs_json` (added within v2: an
 * optional field, a missing one reads as none).
 *
 * Structural only: the write-side rules (`StepDefinitionEntity.create`, the
 * step-definition contracts, `grantsSchema`) are not re-applied, so
 * tightening them never makes a stored step definition unreadable. Error
 * names are not trimmed or checked for uniqueness, retry entries are not
 * checked against the declared errors, grant actions and scopes are plain
 * strings, and concurrency bounds are not checked. Each version's shape is
 * frozen here.
 *
 * The stored grants, JSON Schemas and tool-call shapes are wider than the
 * domain types (`Grant`, `AnyJsonObject`, `StepDefinitionToolCall`); the
 * parsed document is cast to {@link StoredStepDefinitionDocument}, trusting
 * that this code wrote them through the write rules.
 *
 * `tasks` copies `entrypoint`, `tool_call`, `retry` and `grants` from its
 * step, so those shapes are exported for its stored reader.
 *
 * A breaking change to any of these columns adds a new version, a stored
 * schema for it, a `vN → vN+1` converter and a fixture under
 * `tests/pipeline-definitions/step-definition/fixtures/`. See
 * `docs/persistence/json-columns.md`.
 */

const storedJsonSchemaV1 = z.union([
  z.record(z.string(), z.json()),
  z.boolean(),
]);

const storedSourceFileEntrypointV1 = z.looseObject({
  sourceFile: z.string(),
});

/**
 * A package entrypoint (added within v1: widening the entrypoint to a union
 * is not breaking). Version specs, names and integrity are not checked
 * again; see `packageEntrypointSchema` for the write rules.
 */
const storedPackageEntrypointV1 = z.object({
  kind: z.literal("package"),
  package: z.string(),
  versionSpec: z.string(),
  resolvedVersion: z.string(),
  integrity: z.string(),
  module: z.string(),
  factory: z.string(),
  options: z.record(z.string(), z.json()),
});

/** A source-file entrypoint has no `kind`; a package one has `kind: "package"`. */
export const storedStepEntrypointV1 = z.union([
  storedPackageEntrypointV1,
  storedSourceFileEntrypointV1,
]);

export const storedToolCallV1 = z.looseObject({
  server: z.string(),
  tool: z.string(),
  argsTemplate: z.json(),
  toolSchemas: z.looseObject({
    input: storedJsonSchemaV1,
    output: storedJsonSchemaV1.nullable(),
  }),
});

/**
 * `retry_json` entries. In v1 `maxAttempts` counts the retries after the
 * first attempt; in v2 it counts every attempt of a turn, the first
 * included. The shape is the same in both.
 */
export const storedRetryV1 = z.array(
  z.object({
    on: z.array(z.string()),
    maxAttempts: z.number(),
  }),
);

/** v1 → v2 of a `retry` list: each `maxAttempts` gets +1. */
export const retryV1ToV2 = <Entry extends { maxAttempts: number }>(
  retry: Entry[],
): Entry[] =>
  retry.map((entry) => ({ ...entry, maxAttempts: entry.maxAttempts + 1 }));

/**
 * A store grant (`resource: "store"`) names a `namespace` and has no
 * `scope`; a files grant (`resource: "files"`, added within v1: widening the
 * union is not breaking) names a folder `path` and has no `scope`.
 */
export const storedGrantV1 = z.union([
  z.object({
    resource: z.string(),
    action: z.string(),
    scope: z.string(),
    labels: z.array(z.string()).optional(),
    keyPrefix: z.string().optional(),
  }),
  z.object({
    resource: z.literal("store"),
    action: z.string(),
    namespace: z.string(),
  }),
  z.object({
    resource: z.literal("files"),
    action: z.string(),
    path: z.string(),
    overwrite: z.boolean().optional(),
  }),
]);

export const storedGrantsV1 = z.array(storedGrantV1);

/**
 * A missing `per` (every row written before `per` existed, and every
 * per-work-item limit since) means per work item.
 */
export const storedStepConcurrencyV1 = z.object({
  max: z.number(),
  waiting: z.number(),
  per: z.enum(["workItem", "project"]).optional(),
});

const storedStepDefinitionV1Schema = z.object({
  entrypointJson: storedStepEntrypointV1.nullable(),
  toolCallJson: storedToolCallV1.nullable(),
  inputSchemaJson: z.json(),
  resultSchemaJson: z.json().nullable(),
  errorsJson: z.array(z.string()),
  retryJson: storedRetryV1,
  grantsJson: storedGrantsV1,
  concurrencyJson: storedStepConcurrencyV1.nullable(),
  concurrencyGroupsJson: z.array(z.string()).optional().default([]),
  saveOutputsJson: z
    .array(z.object({ from: z.string(), to: z.string() }))
    .optional()
    .default([]),
});

/** A step definition's JSON columns, read into the current domain shapes. */
export type StoredStepDefinitionDocument = {
  entrypointJson: StepDefinitionEntrypoint | null;
  toolCallJson: StepDefinitionToolCall | null;
  inputSchemaJson: AnyJsonObject;
  resultSchemaJson: AnyJsonObject | null;
  errorsJson: string[];
  retryJson: RetryPolicyEntry[];
  grantsJson: Grant[];
  concurrencyJson: StepConcurrency | null;
  concurrencyGroupsJson: string[];
  saveOutputsJson: SaveOutputsRule[];
};

/** v2: v1 with `retry_json`'s `maxAttempts` counting every attempt. */
const storedStepDefinitionV2Schema = storedStepDefinitionV1Schema;

export const CURRENT_STEP_DEFINITION_SCHEMA_VERSION = 2;

/** The JSON columns of a `step_definitions` row. */
export type StoredStepDefinitionColumns = {
  entrypointJson: unknown;
  toolCallJson: unknown;
  inputSchemaJson: unknown;
  resultSchemaJson: unknown;
  errorsJson: unknown;
  retryJson: unknown;
  grantsJson: unknown;
  concurrencyJson: unknown;
  concurrencyGroupsJson?: unknown;
  saveOutputsJson?: unknown;
};

/**
 * Reads a row's JSON columns at `schemaVersion` into the current shapes, or
 * explains why they are unreadable.
 */
export const readStoredStepDefinition = createStoredReader<
  StoredStepDefinitionColumns,
  StoredStepDefinitionDocument,
  1 | 2
>({
  current: CURRENT_STEP_DEFINITION_SCHEMA_VERSION,
  byVersion: {
    1: (columns) =>
      storedStepDefinitionV1Schema
        .transform(({ retryJson, ...rest }) => ({
          ...rest,
          retryJson: retryV1ToV2(retryJson),
        }))
        .safeParse(
          columns,
        ) as z.ZodSafeParseResult<StoredStepDefinitionDocument>,
    2: (columns) =>
      storedStepDefinitionV2Schema.safeParse(
        columns,
      ) as z.ZodSafeParseResult<StoredStepDefinitionDocument>,
  },
});
