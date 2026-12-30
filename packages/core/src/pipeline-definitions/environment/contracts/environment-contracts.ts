import {
  environmentContentSchema,
  environmentNameSchema,
} from "@scarn/core/pipeline-definitions/environment/contracts/environment-format";
import {
  managedRuntimeIdSchema,
  storedEnvVarsSchema,
} from "@scarn/shared-core/environment";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { stepDefinitionKindValues } from "@scarn/core/pipeline-definitions/step-definition/contracts/step-definition-terms";
import type { JsonSchemaObject } from "@scarn/shared-core/pipelines";
import { z } from "zod";

export const publishEnvironmentVersionInputSchema = z.object({
  projectId: uuidV7Schema,
  name: environmentNameSchema,
  content: environmentContentSchema,
});

export type PublishEnvironmentVersionInput = z.input<
  typeof publishEnvironmentVersionInputSchema
>;

export const listEnvironmentsInputSchema = z.object({
  projectId: uuidV7Schema,
});

export type ListEnvironmentsInput = z.input<typeof listEnvironmentsInputSchema>;

export const getEnvironmentInputSchema = z.object({
  projectId: uuidV7Schema,
  name: environmentNameSchema,
  version: z.number().int().positive().optional(),
});

export type GetEnvironmentInput = z.input<typeof getEnvironmentInputSchema>;

export const deleteEnvironmentInputSchema = z.object({
  projectId: uuidV7Schema,
  name: environmentNameSchema,
});

export type DeleteEnvironmentInput = z.input<
  typeof deleteEnvironmentInputSchema
>;

const environmentRuntimeResponseSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("devcontainer"),
    config: z.string().optional(),
  }),
  z.object({ kind: z.literal("managed"), id: managedRuntimeIdSchema }),
  z.object({ kind: z.literal("host") }),
  z.object({ kind: z.literal("image"), ref: z.string() }),
]);

/** A named environment version's content as the API returns it. */
export const environmentContentResponseSchema = z.object({
  runtime: environmentRuntimeResponseSchema.optional(),
  vars: storedEnvVarsSchema.optional(),
  description: z.string().optional(),
  inputsSchemaJson: (
    z.record(z.string(), z.json()) as unknown as z.ZodType<JsonSchemaObject>
  ).optional(),
});

export type EnvironmentContentResponse = z.output<
  typeof environmentContentResponseSchema
>;

const userRefSchema = z.object({
  userId: uuidV7Schema,
  /** `null` when unresolved. */
  username: z.string().nullable(),
});

/** A named environment as listed: its latest version's description and author. */
export const environmentSchema = z.object({
  id: uuidV7Schema,
  projectId: uuidV7Schema,
  name: z.string(),
  description: z.string().nullable(),
  latestVersion: z.number().int(),
  /** Who published the latest version. */
  updatedBy: userRefSchema,
  /** When the latest version was published. */
  updatedAt: z.iso.datetime(),
});

export type EnvironmentContract = z.output<typeof environmentSchema>;

export const environmentVersionSchema = z.object({
  id: uuidV7Schema,
  environmentId: uuidV7Schema,
  version: z.number().int(),
  content: environmentContentResponseSchema,
  contentHash: z.string(),
  createdBy: userRefSchema,
  createdAt: z.iso.datetime(),
});

export type EnvironmentVersionContract = z.output<
  typeof environmentVersionSchema
>;

export const environmentWithVersionSchema = z.object({
  environment: environmentSchema,
  version: environmentVersionSchema,
});

export type EnvironmentWithVersionContract = z.output<
  typeof environmentWithVersionSchema
>;

/** `published` is false when the content matched the latest version and nothing was written. */
export const publishEnvironmentVersionResultSchema =
  environmentWithVersionSchema.extend({ published: z.boolean() });

export type PublishEnvironmentVersionResult = z.output<
  typeof publishEnvironmentVersionResultSchema
>;

export const listEnvironmentOverviewInputSchema = z.object({
  projectId: uuidV7Schema,
});

export type ListEnvironmentOverviewInput = z.input<
  typeof listEnvironmentOverviewInputSchema
>;

export const environmentAssignedStepSchema = z.object({
  stepKey: z.string(),
  stepKind: z.enum(stepDefinitionKindValues),
  /** The active pipelines whose current version contains the step. */
  pipelines: z.array(z.object({ id: uuidV7Schema, name: z.string() })),
});

export type EnvironmentAssignedStepContract = z.output<
  typeof environmentAssignedStepSchema
>;

export const environmentRunStatsSchema = z.object({
  /** Runs on the environment whose status is `running`, however old. */
  runningNow: z.number().int(),
  /** Runs created in the last 7 days. */
  runs7d: z.number().int(),
  /**
   * Median start time over the last 7 days, in milliseconds; `null` with
   * fewer than 5 samples. Start time is the run's `runtime_start_ms`, stored
   * when its runtime is first reported ready.
   */
  p50StartMs: z.number().nullable(),
  /** Runs in the last 7 days that reported a start time. */
  startSamples: z.number().int(),
});

export type EnvironmentRunStatsContract = z.output<
  typeof environmentRunStatsSchema
>;

/** A live named environment with its latest content, where it's used and how its runs went. */
export const environmentOverviewSchema = environmentSchema.extend({
  /** The latest version's content. */
  content: environmentContentResponseSchema,
  /** Active step definitions whose environment names this one, by key. */
  assignedTo: z.array(environmentAssignedStepSchema),
  /** Whether the project's chat defaults name this environment. */
  chatDefaults: z.boolean(),
  stats: environmentRunStatsSchema,
});

export type EnvironmentOverviewContract = z.output<
  typeof environmentOverviewSchema
>;

export const deleteEnvironmentResultSchema = z.object({
  deleted: z.literal(true),
});

export type DeleteEnvironmentResult = z.output<
  typeof deleteEnvironmentResultSchema
>;
