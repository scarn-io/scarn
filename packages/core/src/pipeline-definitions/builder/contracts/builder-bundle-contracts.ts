import { z } from "zod";
import { anyJsonObjectSchema } from "@scarn/core/common/contracts/json";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { starterStepDefinitionSchema } from "@scarn/core/pipeline-definitions/starters/contracts/starter-contracts";
import { versionStatusValues } from "../domain/version-status";

/**
 * What an item of a builder bundle builds on (ADR 0029 decision 4): `null`
 * creates its key, which fails when the project already has an active
 * version of it with different content; a number edits that active version,
 * and saving fails once it is no longer the active one.
 */
const baseSchema = z.number().int().positive().nullable();

/** A starter's step with its `base`; its `version` is ignored. */
export const builderBundleStepSchema = starterStepDefinitionSchema.extend({
  base: baseSchema,
});

export const builderBundleDocumentSchema = z.object({
  base: baseSchema,
  document: anyJsonObjectSchema,
});

/**
 * A **Builder bundle**: agent step definitions, a pipeline document and
 * optionally a project automation document, saved together as a builder
 * session's draft versions. A starter's `steps`, `pipeline` and
 * `automation` fit as they are, with `base: null`.
 */
export const saveBuilderDraftsBodySchema = z
  .object({
    steps: z.array(builderBundleStepSchema),
    pipeline: builderBundleDocumentSchema.nullish(),
    automation: builderBundleDocumentSchema.nullish(),
  })
  .strict();

export const builderSessionParamsSchema = z.object({
  projectId: uuidV7Schema,
  sessionId: uuidV7Schema,
});

export const saveBuilderDraftsInputSchema = saveBuilderDraftsBodySchema.extend({
  projectId: uuidV7Schema,
  sessionId: uuidV7Schema,
  /** The designer's task run that saved the drafts; null from a person. */
  savedByTaskRunId: uuidV7Schema.nullish(),
});

/**
 * A running Task's agent saving a builder bundle under its chat's builder
 * session; the run's claim token is the credential.
 */
export const saveTaskRunPipelineDraftsInputSchema = saveBuilderDraftsBodySchema
  .extend({ claimToken: z.string().trim().min(1) })
  .strict();

export const builderSessionInputSchema = builderSessionParamsSchema;

const versionStatusSchema = z.enum(versionStatusValues);

export const draftedBuilderStepSchema = z.object({
  key: z.string(),
  id: uuidV7Schema,
  version: z.number().int().positive(),
  /** `active` when the project's active version already had this content. */
  status: z.enum(["draft", "active"]),
  base: baseSchema,
  /** False when nothing new was stored. */
  saved: z.boolean(),
});

export const draftedBuilderPipelineSchema = z.object({
  id: uuidV7Schema,
  key: z.string(),
  versionId: uuidV7Schema,
  version: z.number().int().positive(),
  status: versionStatusSchema,
  base: baseSchema,
  saved: z.boolean(),
});

export const draftedBuilderAutomationSchema = draftedBuilderPipelineSchema;

/** What saving a bundle as drafts stored, and the validators' warnings. */
export const saveBuilderDraftsResultSchema = z.object({
  steps: z.array(draftedBuilderStepSchema),
  pipeline: draftedBuilderPipelineSchema.nullable(),
  automation: draftedBuilderAutomationSchema.nullable(),
  /** E.g. `PIPELINE_UNGATED_SIDE_EFFECT`; they never block. */
  warnings: z.array(z.string()),
});

/** A draft's step version; `status` is `active` once Save made it so. */
export const builderDraftStepVersionSchema = draftedBuilderStepSchema.omit({
  base: true,
  saved: true,
});

/** A draft's pipeline or automation version. */
export const builderDraftDocumentVersionSchema =
  draftedBuilderPipelineSchema.omit({ base: true, saved: true });

/**
 * One draft of a builder session (ADR 0029 decision 21): a save of a bundle
 * that changed what the session holds, numbered from 1 (a starter's
 * bundle is draft 1). `bundle` is the bundle as saved, each item with its
 * `base`, in the shape `POST …/drafts` takes, so Restore posts it back as
 * it is. `versions` are the versions it saved or reused.
 */
export const builderDraftSchema = z.object({
  number: z.number().int().positive(),
  /** The designer's task run that saved it; null from a person or a starter. */
  savedByTaskRunId: uuidV7Schema.nullable(),
  createdAt: z.string(),
  /** Whether Save made this draft the session's saved state. */
  saved: z.boolean(),
  /** The machine of the run that saved it, when the worker reported one. */
  machineName: z.string().nullable(),
  /** The AI provider that machine works with (`anthropic`), when known. */
  provider: z.string().nullable(),
  bundle: saveBuilderDraftsBodySchema.extend({
    pipeline: builderBundleDocumentSchema.nullable(),
    automation: builderBundleDocumentSchema.nullable(),
  }),
  versions: z.object({
    steps: z.array(builderDraftStepVersionSchema),
    pipeline: builderDraftDocumentVersionSchema.nullable(),
    automation: builderDraftDocumentVersionSchema.nullable(),
  }),
});

/**
 * The session's latest draft, null before its first. The builder shows
 * "Saved" while `draft.saved`: nothing has been drafted since Save.
 */
export const builderSessionDraftsSchema = z.object({
  draft: builderDraftSchema.nullable(),
});

/** A draft in the session's history, for the chat's "Saved draft 3 · View". */
export const builderDraftSummarySchema = builderDraftSchema.pick({
  number: true,
  savedByTaskRunId: true,
  createdAt: true,
  saved: true,
});

export const builderDraftListSchema = z.array(builderDraftSummarySchema);

export const builderDraftParamsSchema = builderSessionParamsSchema.extend({
  number: z.coerce.number().int().positive(),
});

export const savedBuilderStepSchema = z.object({
  key: z.string(),
  id: uuidV7Schema,
  version: z.number().int().positive(),
  /** False when it was already active. */
  activated: z.boolean(),
});

export const savedBuilderPipelineSchema = z.object({
  id: uuidV7Schema,
  key: z.string(),
  versionId: uuidV7Schema,
  version: z.number().int().positive(),
  activated: z.boolean(),
});

export const savedBuilderAutomationSchema = savedBuilderPipelineSchema.extend({
  enabled: z.boolean(),
});

/** What Save made active; saving again with no newer drafts activates nothing. */
export const saveBuilderSessionResultSchema = z.object({
  steps: z.array(savedBuilderStepSchema),
  pipeline: savedBuilderPipelineSchema.nullable(),
  automation: savedBuilderAutomationSchema.nullable(),
});

export type BuilderBundleStep = z.infer<typeof builderBundleStepSchema>;
export type SaveBuilderDraftsInput = z.input<
  typeof saveBuilderDraftsInputSchema
>;
export type SaveBuilderDraftsResult = z.infer<
  typeof saveBuilderDraftsResultSchema
>;
export type SaveTaskRunPipelineDraftsInput = z.input<
  typeof saveTaskRunPipelineDraftsInputSchema
>;
export type BuilderSessionInput = z.input<typeof builderSessionInputSchema>;
export type BuilderSessionDrafts = z.infer<typeof builderSessionDraftsSchema>;
export type BuilderDraft = z.infer<typeof builderDraftSchema>;
export type BuilderDraftSummary = z.infer<typeof builderDraftSummarySchema>;
export type BuilderDraftInput = z.input<typeof builderDraftParamsSchema>;
export type SaveBuilderSessionResult = z.infer<
  typeof saveBuilderSessionResultSchema
>;
