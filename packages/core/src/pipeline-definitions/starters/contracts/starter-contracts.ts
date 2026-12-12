import { z } from "zod";
import { anyJsonObjectSchema } from "@scarn/core/common/contracts/json";
import { repoConfigInputSchema } from "@scarn/core/common/contracts/repo-config";
import { grantsSchema } from "@scarn/core/tasks/task/domain/grants";
import { stepRetryEntrySchema } from "@scarn/core/pipeline-definitions/step-definition/contracts/step-definition-contracts";

const nonEmptyStringSchema = z.string().trim().min(1);

/**
 * A starter's agent step definition, resolved to what upserting it takes
 * (`upsertStepDefinitionInputSchema`) minus `projectId`.
 */
export const starterStepDefinitionSchema = z.object({
  key: nonEmptyStringSchema,
  name: nonEmptyStringSchema,
  description: nonEmptyStringSchema,
  prompt: nonEmptyStringSchema,
  version: z.number().int().positive(),
  kind: z.literal("user_defined"),
  inputSchemaJson: anyJsonObjectSchema,
  resultSchemaJson: anyJsonObjectSchema.nullable(),
  errors: z.array(nonEmptyStringSchema),
  retry: z.array(stepRetryEntrySchema),
  grants: grantsSchema,
  maxTurns: z.number().int().positive().nullable(),
  grantRequests: z.boolean(),
  status: z.literal("active"),
  repo: repoConfigInputSchema.optional(),
});

/** One validator problem: a JSON pointer into the document it was found in. */
export const starterValidationIssueSchema = z.object({
  code: z.string(),
  path: z.string(),
  message: z.string(),
  hint: z.string().optional(),
});

export const starterSchema = z.object({
  key: nonEmptyStringSchema,
  name: nonEmptyStringSchema,
  pitch: nonEmptyStringSchema,
  trigger: nonEmptyStringSchema,
  steps: z.array(starterStepDefinitionSchema),
  pipeline: anyJsonObjectSchema,
  automation: anyJsonObjectSchema.nullable(),
  /** What the validators found; empty for every shipped starter. */
  issues: z.object({
    pipeline: z.array(starterValidationIssueSchema),
    automation: z.array(starterValidationIssueSchema),
  }),
});

export type StarterStepDefinitionContract = z.infer<
  typeof starterStepDefinitionSchema
>;
export type StarterValidationIssueContract = z.infer<
  typeof starterValidationIssueSchema
>;
export type StarterContract = z.infer<typeof starterSchema>;
