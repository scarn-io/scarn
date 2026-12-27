import { anyJsonObjectSchema } from "@scarn/core/common/contracts/json";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { z } from "zod";
import {
  setupOwnerSchema,
  takenOverFromSchema,
} from "@scarn/core/pipeline-definitions/setup/contracts/setup-contracts";
import {
  pushGitInputSchema,
  versionProvenanceSchema,
} from "@scarn/core/pipeline-definitions/builder/contracts/version-origin-contracts";

const nonEmptyStringSchema = z.string().trim().min(1);

export const pinnedStepSchema = z.object({
  stepKey: nonEmptyStringSchema,
  stepDefinitionId: uuidV7Schema,
});

/** One published version: the validated document and the step versions it pinned. */
export const pipelineVersionSchema = z.object({
  id: uuidV7Schema,
  pipelineDefinitionId: uuidV7Schema,
  version: z.number().int().positive(),
  schemaVersion: z.number().int().positive(),
  contentHash: nonEmptyStringSchema,
  definition: anyJsonObjectSchema,
  steps: z.array(pinnedStepSchema),
  ...versionProvenanceSchema.shape,
  createdAt: z.iso.datetime(),
});

export const pipelineVersionSummarySchema = pipelineVersionSchema.omit({
  definition: true,
  steps: true,
});

export const pipelineDefinitionSchema = z.object({
  id: uuidV7Schema,
  projectId: uuidV7Schema,
  key: nonEmptyStringSchema,
  name: nonEmptyStringSchema,
  archivedAt: z.iso.datetime().nullable(),
  /** The active version: new runs start on it. */
  currentVersion: pipelineVersionSchema.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

/** A pipeline as the pipelines list shows it, with the setup that owns it (null when in git). */
export const pipelineDefinitionListItemSchema = pipelineDefinitionSchema.extend(
  {
    setup: setupOwnerSchema,
  },
);

export const createPipelineDefinitionInputSchema = z.object({
  projectId: uuidV7Schema,
  key: nonEmptyStringSchema,
  name: nonEmptyStringSchema,
  /** Published as version 1 when present. */
  document: anyJsonObjectSchema.optional(),
  ...pushGitInputSchema.shape,
});

export const publishPipelineVersionInputSchema = z.object({
  pipelineDefinitionId: uuidV7Schema,
  document: anyJsonObjectSchema,
  ...pushGitInputSchema.shape,
});

export const pipelineVersionRefInputSchema = z.object({
  pipelineDefinitionId: uuidV7Schema,
  version: z.number().int().positive(),
});

export const getPipelineDefinitionInputSchema = uuidV7Schema;
export const listPipelineDefinitionsByProjectIdInputSchema = uuidV7Schema;

/**
 * `published: false` when the document and pinned steps matched the latest
 * version. `warnings` are the validator's warnings about the document, one
 * line each; they never block publishing.
 */
export const publishPipelineVersionResultSchema = z.object({
  published: z.boolean(),
  version: pipelineVersionSchema,
  pipelineDefinition: pipelineDefinitionSchema,
  warnings: z.array(z.string()),
  /** The setup this push took the pipeline over from, if any. */
  takenOverFrom: takenOverFromSchema,
});

/** A step node's card-footer summary; see `listStepSummaries`. */
export { stepSummarySchema } from "@scarn/sdk/contracts/pipeline-document";
export type { StepSummary as StepSummaryContract } from "@scarn/sdk/contracts/pipeline-document";

export type PinnedStepContract = z.infer<typeof pinnedStepSchema>;
export type PipelineVersionContract = z.infer<typeof pipelineVersionSchema>;
export type PipelineVersionSummaryContract = z.infer<
  typeof pipelineVersionSummarySchema
>;
export type PipelineDefinitionContract = z.infer<
  typeof pipelineDefinitionSchema
>;
export type PipelineDefinitionListItemContract = z.infer<
  typeof pipelineDefinitionListItemSchema
>;
export type CreatePipelineDefinitionInput = z.input<
  typeof createPipelineDefinitionInputSchema
>;
export type PublishPipelineVersionInput = z.input<
  typeof publishPipelineVersionInputSchema
>;
export type PipelineVersionRefInput = z.input<
  typeof pipelineVersionRefInputSchema
>;
export type GetPipelineDefinitionInput = z.input<
  typeof getPipelineDefinitionInputSchema
>;
export type ListPipelineDefinitionsByProjectIdInput = z.input<
  typeof listPipelineDefinitionsByProjectIdInputSchema
>;
export type PublishPipelineVersionResult = z.infer<
  typeof publishPipelineVersionResultSchema
>;
