import { z } from "zod";
import { anyJsonObjectSchema } from "@scarn/core/common/contracts/json";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";

/**
 * The definitions a push is about to publish. Each item is the body its own
 * publish route takes, plus the key or name that route has in its path.
 * Items are only checked to be objects here: their formats are checked by
 * `validateDefinitions`, which reports problems as issues rather than
 * refusing the request.
 */
export const validateDefinitionsBodySchema = z.object({
  environments: z
    .array(z.object({ name: z.string(), content: anyJsonObjectSchema }))
    .default([]),
  concurrencyGroups: z
    .array(z.object({ key: z.string(), content: anyJsonObjectSchema }))
    .default([]),
  connectors: z.array(anyJsonObjectSchema).max(200).default([]),
  steps: z.array(anyJsonObjectSchema).default([]),
  pipelines: z
    .array(z.object({ key: z.string(), document: anyJsonObjectSchema }))
    .default([]),
  automations: z
    .array(z.object({ key: z.string(), document: anyJsonObjectSchema }))
    .default([]),
});

export const validateDefinitionsInputSchema =
  validateDefinitionsBodySchema.extend({ projectId: uuidV7Schema });

export const definitionKindValues = [
  "environment",
  "concurrencyGroup",
  "connector",
  "step",
  "pipeline",
  "automation",
] as const;

export const definitionIssueSchema = z.object({
  kind: z.enum(definitionKindValues),
  /** The item's key or name. */
  key: z.string(),
  /** RFC 6901 JSON pointer inside the item; empty for the item as a whole. */
  path: z.string(),
  /** `<KIND>_<RULE>`, the code the kind's publish route returns. */
  code: z.string(),
  message: z.string(),
});

export const validateDefinitionsResultSchema = z.object({
  valid: z.boolean(),
  issues: z.array(definitionIssueSchema),
});

export type ValidateDefinitionsInput = z.input<
  typeof validateDefinitionsInputSchema
>;
export type ParsedDefinitionBatch = Omit<
  z.output<typeof validateDefinitionsInputSchema>,
  "projectId"
>;
export type DefinitionKind = (typeof definitionKindValues)[number];
export type DefinitionIssue = z.infer<typeof definitionIssueSchema>;
export type ValidateDefinitionsResult = z.infer<
  typeof validateDefinitionsResultSchema
>;
