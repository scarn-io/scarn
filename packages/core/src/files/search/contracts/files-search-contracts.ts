import { z } from "zod";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { projectFileSchema } from "../../project-file/contracts/project-file-contracts";
import { PROJECT_FILE_LIMITS } from "../../project-file/contracts/project-file-limits";
import {
  RUN_OUTPUTS_OTHER,
  runOutputEntrySchema,
} from "../../run-outputs/contracts/run-outputs-contracts";

/** The shortest `q` a search takes, after trimming. */
export const FILES_SEARCH_MIN_QUERY_LENGTH = 2;

export const FILES_SEARCH_DEFAULT_LIMIT = 50;

/** `all` searches project files, then `/runs`; the others just one area. */
export const filesSearchScopeSchema = z.enum(["all", "files", "runs"]);

export type FilesSearchScope = z.infer<typeof filesSearchScopeSchema>;

/**
 * Where a page ends; pass a page's `nextAfter` back unchanged. Project files
 * whose path matches come first, by path; then project files whose content
 * matches (and whose path doesn't), by path; then run outputs, newest
 * first. A `content` cursor with no path starts at the first content match,
 * a `runs` cursor with no position at the first run output.
 */
export const filesSearchCursorSchema = z.discriminatedUnion("area", [
  z.object({ area: z.literal("files"), path: z.string() }),
  z.object({ area: z.literal("content"), path: z.string().optional() }),
  z.object({
    area: z.literal("runs"),
    createdAt: z.string().optional(),
    id: z.string().optional(),
  }),
]);

export type FilesSearchCursor = z.infer<typeof filesSearchCursorSchema>;

export const searchProjectFilesInputSchema = z.object({
  projectId: uuidV7Schema,
  q: z
    .string()
    .trim()
    .min(FILES_SEARCH_MIN_QUERY_LENGTH)
    .max(PROJECT_FILE_LIMITS.maxPathLength),
  scope: filesSearchScopeSchema.default("all"),
  after: filesSearchCursorSchema.optional(),
  limit: z
    .number()
    .int()
    .min(1)
    .max(PROJECT_FILE_LIMITS.listPageSize)
    .optional(),
});

export type SearchProjectFilesInput = z.input<
  typeof searchProjectFilesInputSchema
>;

/**
 * What a hit matched: its path, or (project files only) its content, with
 * a one-line `snippet` of the text around the match.
 */
const pathMatchSchema = z.object({ in: z.literal("path") });

export const filesSearchMatchSchema = z.discriminatedUnion("in", [
  pathMatchSchema,
  z.object({ in: z.literal("content"), snippet: z.string() }),
]);

export type FilesSearchMatch = z.infer<typeof filesSearchMatchSchema>;

/** The `/runs` level a run output sits at, as `listRunOutputs` takes it. */
export const runOutputLocationSchema = z.object({
  pipelineGraphId: z.union([uuidV7Schema, z.literal(RUN_OUTPUTS_OTHER)]),
  pipelineRunId: uuidV7Schema.optional(),
  nodeKey: z.string().optional(),
  taskId: uuidV7Schema.optional(),
  taskRunId: uuidV7Schema.optional(),
  folder: z.string(),
});

export type RunOutputLocation = z.infer<typeof runOutputLocationSchema>;

/** The display names of the folders a run output sits in under `/runs`. */
export const runOutputPlaceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("step"),
    pipelineName: z.string(),
    runStartedAt: z.string(),
    runShortId: z.string(),
    nodeKey: z.string(),
  }),
  z.object({
    kind: z.literal("other"),
    taskName: z.string(),
    runStartedAt: z.string(),
    runShortId: z.string(),
  }),
]);

export const filesSearchHitSchema = z.discriminatedUnion("area", [
  projectFileSchema.extend({
    area: z.literal("files"),
    type: z.literal("file"),
    match: filesSearchMatchSchema,
  }),
  runOutputEntrySchema.extend({
    area: z.literal("runs"),
    /**
     * Its full path under `/runs`, by the listing's folder names, run
     * start times in UTC.
     */
    runsPath: z.string(),
    place: runOutputPlaceSchema,
    location: runOutputLocationSchema,
    match: pathMatchSchema,
  }),
]);

export type FilesSearchHitContract = z.infer<typeof filesSearchHitSchema>;

export const filesSearchPageSchema = z.object({
  items: z.array(filesSearchHitSchema),
  nextAfter: filesSearchCursorSchema.nullable(),
});

export type FilesSearchPageContract = z.infer<typeof filesSearchPageSchema>;
