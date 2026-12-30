import { z } from "zod";
import { parseProjectFolderPath } from "@scarn/core/files/project-file/contracts/project-file-path";

const filesGrantPathSchema = z.string().refine(
  (path) => {
    try {
      parseProjectFolderPath(path);
      return true;
    } catch {
      return false;
    }
  },
  {
    message:
      "A files grant's path must be '/' or a folder path such as /reports, outside /runs",
  },
);

const filesResource = z.literal("files");

/**
 * A **files grant** (ADR 0037 decision 5): a step may `read`, `write` or
 * `delete` under one folder of its project's Files, the folder and
 * everything below it. `write` implies `read` and only creates new files
 * unless `overwrite` is set; `delete` implies `write` with `overwrite`.
 * Like a store grant it has no scope: it always covers the Task's project.
 */
export const filesGrantSchema = z.discriminatedUnion("action", [
  z.object({
    resource: filesResource,
    action: z.literal("read"),
    path: filesGrantPathSchema,
  }),
  z.object({
    resource: filesResource,
    action: z.literal("write"),
    path: filesGrantPathSchema,
    overwrite: z.boolean().optional(),
  }),
  z.object({
    resource: filesResource,
    action: z.literal("delete"),
    path: filesGrantPathSchema,
  }),
]);
