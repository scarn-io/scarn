import { z } from "zod";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { artifactKindSchema } from "@scarn/core/tasks/task-artifact/contracts/task-artifact-contracts";
import type { ProjectFolderEntry } from "../application/project-file-repo";
import {
  PROJECT_FILE_LIMITS,
  type ProjectFileEntity,
} from "../domain/project-file";

const pathSchema = z.string().max(PROJECT_FILE_LIMITS.maxPathLength);
const ifRevisionSchema = z.number().int().min(0).optional();

export const createFileUploadInputSchema = z.object({
  projectId: uuidV7Schema,
  path: pathSchema,
  contentType: z.string().trim().min(1).max(255).optional(),
  sizeBytes: z.number().int().min(0),
  ifRevision: ifRevisionSchema,
});

export type CreateFileUploadInput = z.input<typeof createFileUploadInputSchema>;

export const fileUploadSchema = z.object({
  uploadId: uuidV7Schema,
  uploadUrl: z.string(),
  expiresInSeconds: z.number().int(),
});

export type FileUploadContract = z.infer<typeof fileUploadSchema>;

export const recordFileUploadInputSchema = z.object({
  projectId: uuidV7Schema,
  uploadId: uuidV7Schema,
  sizeBytes: z.number().int().min(0),
});

export type RecordFileUploadInput = z.input<typeof recordFileUploadInputSchema>;

export const projectFileSchema = z.object({
  id: uuidV7Schema,
  path: z.string(),
  name: z.string(),
  /** Goes up by one on every write; pass it back as `ifRevision`. */
  revision: z.number().int(),
  sizeBytes: z.number().int(),
  contentType: z.string(),
  kind: artifactKindSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  updatedByUserId: uuidV7Schema.nullable(),
  updatedByTaskRunId: uuidV7Schema.nullable(),
});

export type ProjectFileContract = z.infer<typeof projectFileSchema>;

export const projectFileToContract = (
  file: ProjectFileEntity,
): ProjectFileContract => ({
  id: file.id,
  path: file.path,
  name: file.path.slice(file.path.lastIndexOf("/") + 1),
  revision: file.revision,
  sizeBytes: file.sizeBytes,
  contentType: file.contentType,
  kind: file.kind,
  createdAt: file.createdAt.toISOString(),
  updatedAt: file.updatedAt.toISOString(),
  updatedByUserId: file.updatedByUserId,
  updatedByTaskRunId: file.updatedByTaskRunId,
});

export const projectFileListSortSchema = z.enum(["name", "modified"]);

/** Where a page ends; pass a page's `nextAfter` back unchanged. */
export const projectFileListCursorSchema = z.object({
  type: z.enum(["folder", "file"]),
  name: z.string(),
  updatedAt: z.string(),
});

export const listProjectFilesInputSchema = z.object({
  projectId: uuidV7Schema,
  folder: pathSchema.default("/"),
  after: projectFileListCursorSchema.optional(),
  limit: z
    .number()
    .int()
    .min(1)
    .max(PROJECT_FILE_LIMITS.listPageSize)
    .optional(),
  sort: projectFileListSortSchema.default("name"),
  q: z.string().trim().max(PROJECT_FILE_LIMITS.maxPathLength).optional(),
  kind: artifactKindSchema.optional(),
});

export type ListProjectFilesInput = z.input<typeof listProjectFilesInputSchema>;

export const projectFolderSummarySchema = z.object({
  type: z.literal("folder"),
  name: z.string(),
  path: z.string(),
  updatedAt: z.string(),
  fileCount: z.number().int(),
  sizeBytes: z.number().int(),
});

export const projectFolderEntrySchema = z.discriminatedUnion("type", [
  projectFolderSummarySchema,
  projectFileSchema.extend({ type: z.literal("file") }),
]);

export type ProjectFolderEntryContract = z.infer<
  typeof projectFolderEntrySchema
>;

export const projectFolderEntryToContract = (
  entry: ProjectFolderEntry,
): ProjectFolderEntryContract =>
  entry.type === "folder"
    ? { ...entry, updatedAt: entry.updatedAt.toISOString() }
    : { type: "file", ...projectFileToContract(entry.file) };

export const projectFolderPageSchema = z.object({
  folder: z.string(),
  items: z.array(projectFolderEntrySchema),
  nextAfter: projectFileListCursorSchema.nullable(),
});

export type ProjectFolderPageContract = z.infer<typeof projectFolderPageSchema>;

/** A file by `path` or by `id`; exactly one. */
export const getProjectFileInputSchema = z
  .object({
    projectId: uuidV7Schema,
    path: pathSchema.optional(),
    id: uuidV7Schema.optional(),
  })
  .refine((input) => (input.path === undefined) !== (input.id === undefined), {
    message: "Pass exactly one of path and id",
  });

export type GetProjectFileInput = z.input<typeof getProjectFileInputSchema>;

export const projectFileDownloadUrlSchema = z.object({
  file: projectFileSchema,
  /** A short-lived presigned GET URL, or null when the store can't presign. */
  url: z.string().nullable(),
  expiresInSeconds: z.number().int(),
});

export type ProjectFileDownloadUrlContract = z.infer<
  typeof projectFileDownloadUrlSchema
>;

export const moveProjectFilesInputSchema = z.object({
  projectId: uuidV7Schema,
  from: pathSchema,
  to: pathSchema,
});

export type MoveProjectFilesInput = z.input<typeof moveProjectFilesInputSchema>;

export const movedProjectFilesSchema = z.object({
  moved: z.array(
    z.object({ id: uuidV7Schema, from: z.string(), to: z.string() }),
  ),
});

export type MovedProjectFilesContract = z.infer<typeof movedProjectFilesSchema>;

export const deleteProjectFilesInputSchema = z.object({
  projectId: uuidV7Schema,
  paths: z.array(pathSchema).min(1).max(PROJECT_FILE_LIMITS.listPageSize),
  /** Only with a single path: the file must be at this revision. */
  ifRevision: ifRevisionSchema,
});

export type DeleteProjectFilesInput = z.input<
  typeof deleteProjectFilesInputSchema
>;

export const deletedProjectFilesSchema = z.object({
  /** The paths that held a file and no longer do. */
  deleted: z.array(z.string()),
  bytesFreed: z.number().int(),
});

export type DeletedProjectFilesContract = z.infer<
  typeof deletedProjectFilesSchema
>;

/**
 * A run output to copy into Files: one artifact or one bundle, exactly one.
 * For an artifact, `destination` is a file path, or a folder ending in `/`
 * that receives the artifact under its own file name. For a bundle it is the
 * folder its files are copied under, keeping their paths inside the bundle.
 * `ifRevision` applies to every file written; `0` makes the save create-only.
 */
export const saveRunOutputToFilesBodySchema = z.object({
  artifactId: uuidV7Schema.optional(),
  bundleId: uuidV7Schema.optional(),
  destination: pathSchema,
  ifRevision: ifRevisionSchema,
});

export const saveRunOutputToFilesInputSchema =
  saveRunOutputToFilesBodySchema.extend({ projectId: uuidV7Schema });

export type SaveRunOutputToFilesInput = z.input<
  typeof saveRunOutputToFilesInputSchema
>;

export const savedRunOutputSchema = z.object({
  /** The files written, in path order. */
  files: z.array(projectFileSchema),
});

export type SavedRunOutputContract = z.infer<typeof savedRunOutputSchema>;

export const getProjectFilesUsageInputSchema = z.object({
  projectId: uuidV7Schema,
});

export type GetProjectFilesUsageInput = z.input<
  typeof getProjectFilesUsageInputSchema
>;

/**
 * What a running step adds to a people input in place of `projectId`: the
 * claim it calls under. The project is always the run's own.
 */
export const taskRunFilesCallSchema = z.object({
  claimToken: z.string().trim().min(1),
});

export type TaskRunFilesInput<Input extends { projectId: unknown }> = Omit<
  Input,
  "projectId"
> &
  z.input<typeof taskRunFilesCallSchema>;

export const taskRunOutputInputSchema = taskRunFilesCallSchema.extend({
  artifactId: uuidV7Schema,
});

export type TaskRunOutputInput = z.input<typeof taskRunOutputInputSchema>;

/** One of the run's own outputs with a short-lived presigned GET `url`. */
export const taskRunOutputDownloadUrlSchema = z.object({
  artifactId: uuidV7Schema,
  taskRunId: uuidV7Schema,
  relativeStorePath: z.string(),
  sizeBytes: z.number().int(),
  contentType: z.string().nullable(),
  /** Null when the store can't presign. */
  url: z.string().nullable(),
  expiresInSeconds: z.number().int(),
});

export type TaskRunOutputDownloadUrlContract = z.infer<
  typeof taskRunOutputDownloadUrlSchema
>;

/** The project's file count and bytes, and the caps (`null` for none). */
export const projectFilesUsageSchema = z.object({
  files: z.number().int(),
  bytes: z.number().int(),
  limits: z.object({
    maxFiles: z.number().int().nullable(),
    maxFileSizeBytes: z.number().int(),
    maxStorageBytes: z.number().int().nullable(),
  }),
});

export type ProjectFilesUsageContract = z.infer<typeof projectFilesUsageSchema>;
