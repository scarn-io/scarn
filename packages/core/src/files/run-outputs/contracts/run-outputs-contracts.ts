import { z } from "zod";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { artifactKindSchema } from "@scarn/core/tasks/task-artifact/contracts/task-artifact-contracts";
import { PROJECT_FILE_LIMITS } from "../../project-file/contracts/project-file-limits";

/** The `pipelineGraphId` that addresses Task runs outside a pipeline run. */
export const RUN_OUTPUTS_OTHER = "other";

export const runOutputsSortSchema = z.enum(["name", "modified"]);

/** Where a page ends; pass a page's `nextAfter` back unchanged. */
export const runOutputsCursorSchema = z.object({
  rank: z.number().int().min(0),
  name: z.string(),
  updatedAt: z.string(),
  id: z.string(),
});

/**
 * One level of `/runs`. With no ids, the pipelines (and `Other`). With a
 * `pipelineGraphId`, its runs; add `pipelineRunId` for the run's steps, and
 * `nodeKey` for the step's outputs at `folder`. With `pipelineGraphId:
 * "other"`, the Tasks run outside a pipeline run; add `taskId` for its runs,
 * and `taskRunId` for the run's outputs at `folder`.
 */
export const listRunOutputsInputSchema = z.object({
  projectId: uuidV7Schema,
  pipelineGraphId: z
    .union([uuidV7Schema, z.literal(RUN_OUTPUTS_OTHER)])
    .optional(),
  pipelineRunId: uuidV7Schema.optional(),
  nodeKey: z.string().min(1).max(PROJECT_FILE_LIMITS.maxPathLength).optional(),
  taskId: uuidV7Schema.optional(),
  taskRunId: uuidV7Schema.optional(),
  folder: z.string().max(PROJECT_FILE_LIMITS.maxPathLength).default("/"),
  after: runOutputsCursorSchema.optional(),
  limit: z
    .number()
    .int()
    .min(1)
    .max(PROJECT_FILE_LIMITS.listPageSize)
    .optional(),
  sort: runOutputsSortSchema.default("name"),
});

export type ListRunOutputsInput = z.input<typeof listRunOutputsInputSchema>;

const folderStats = {
  name: z.string(),
  /** The newest `createdAt` of any output under it, expired ones included. */
  updatedAt: z.string(),
  outputCount: z.number().int(),
};

/** An output in `/runs`; `path` is inside its step's or run's outputs. */
export const runOutputEntrySchema = z.object({
  type: z.literal("output"),
  name: z.string(),
  path: z.string(),
  artifactId: uuidV7Schema,
  taskRunId: uuidV7Schema,
  relativeStorePath: z.string(),
  sizeBytes: z.number().int().nullable(),
  contentType: z.string().nullable(),
  kind: artifactKindSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  expiresAt: z.string(),
  expired: z.boolean(),
  bundle: z.object({ id: uuidV7Schema, name: z.string() }).nullable(),
});

export const runOutputsEntrySchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("pipeline"),
    ...folderStats,
    pipelineGraphId: uuidV7Schema,
    key: z.string(),
  }),
  z.object({ type: z.literal("other"), ...folderStats }),
  z.object({
    type: z.literal("pipelineRun"),
    ...folderStats,
    pipelineRunId: uuidV7Schema,
    startedAt: z.string(),
    shortId: z.string(),
  }),
  z.object({ type: z.literal("step"), ...folderStats, nodeKey: z.string() }),
  z.object({ type: z.literal("task"), ...folderStats, taskId: uuidV7Schema }),
  z.object({
    type: z.literal("taskRun"),
    ...folderStats,
    taskRunId: uuidV7Schema,
    startedAt: z.string(),
    shortId: z.string(),
  }),
  z.object({ type: z.literal("folder"), ...folderStats, path: z.string() }),
  runOutputEntrySchema,
]);

export type RunOutputsEntryContract = z.infer<typeof runOutputsEntrySchema>;

export const runOutputsPageSchema = z.object({
  items: z.array(runOutputsEntrySchema),
  nextAfter: runOutputsCursorSchema.nullable(),
});

export type RunOutputsPageContract = z.infer<typeof runOutputsPageSchema>;
