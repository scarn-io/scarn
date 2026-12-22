import { z } from "zod";
import { CoreValidationError } from "@scarn/core/lib/errors";
import {
  projectFileListCursorSchema,
  projectFolderPageSchema,
  type ProjectFolderPageContract,
} from "@scarn/core/files/project-file/contracts/project-file-contracts";
import {
  runOutputsCursorSchema,
  runOutputsPageSchema,
  type RunOutputsPageContract,
} from "@scarn/core/files/run-outputs/contracts/run-outputs-contracts";
import {
  filesSearchCursorSchema,
  filesSearchPageSchema,
  type FilesSearchPageContract,
} from "@scarn/core/files/search/contracts/files-search-contracts";

/**
 * Files listings page with an opaque `after`: the core cursor as base64url
 * JSON. Clients pass a page's `nextAfter` back unchanged.
 */

const MAX_CURSOR_LENGTH = 2048;

export const FILES_INVALID_CURSOR = "FILES_INVALID_CURSOR";

const encodeCursor = (cursor: object): string =>
  Buffer.from(JSON.stringify(cursor)).toString("base64url");

const decodeCursor = <Schema extends z.ZodType>(
  value: string,
  schema: Schema,
): z.output<Schema> => {
  try {
    if (value.length > MAX_CURSOR_LENGTH || !/^[A-Za-z0-9_-]+$/.test(value)) {
      throw new Error("Invalid cursor encoding");
    }
    return schema.parse(
      JSON.parse(Buffer.from(value, "base64url").toString("utf8")),
    );
  } catch {
    throw new CoreValidationError(
      "The `after` cursor is not one this listing returned",
      FILES_INVALID_CURSOR,
    );
  }
};

export const filesCursorQuerySchema = z
  .string()
  .max(MAX_CURSOR_LENGTH)
  .optional();

export const decodeProjectFilesCursor = (value: string | undefined) =>
  value === undefined
    ? undefined
    : decodeCursor(value, projectFileListCursorSchema);

export const decodeRunOutputsCursor = (value: string | undefined) =>
  value === undefined ? undefined : decodeCursor(value, runOutputsCursorSchema);

export const decodeFilesSearchCursor = (value: string | undefined) =>
  value === undefined
    ? undefined
    : decodeCursor(value, filesSearchCursorSchema);

export const projectFolderResponseSchema = projectFolderPageSchema.extend({
  nextAfter: z.string().nullable(),
});

export const runOutputsResponseSchema = runOutputsPageSchema.extend({
  nextAfter: z.string().nullable(),
});

export const filesSearchResponseSchema = filesSearchPageSchema.extend({
  nextAfter: z.string().nullable(),
});

export type ProjectFolderPageResponse = z.infer<
  typeof projectFolderResponseSchema
>;

export type RunOutputsPageResponse = z.infer<typeof runOutputsResponseSchema>;

export const projectFolderPageResponse = (
  page: ProjectFolderPageContract,
): ProjectFolderPageResponse => ({
  ...page,
  nextAfter: page.nextAfter && encodeCursor(page.nextAfter),
});

export const runOutputsPageResponse = (
  page: RunOutputsPageContract,
): RunOutputsPageResponse => ({
  ...page,
  nextAfter: page.nextAfter && encodeCursor(page.nextAfter),
});

export const filesSearchPageResponse = (
  page: FilesSearchPageContract,
): z.infer<typeof filesSearchResponseSchema> => ({
  ...page,
  nextAfter: page.nextAfter && encodeCursor(page.nextAfter),
});
