import { z } from "zod";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { createStoredReader } from "@scarn/core/lib/db/stored-json";
import type {
  StoredOutboxPayloadColumns,
  StoredOutboxResultColumns,
} from "@scarn/core/lib/outbox/outbox-handler";

/** Indexes one revision of a project file's content for content search. */
export const FILE_CONTENT_INDEX_TOPIC = "project-file.content-index";

const payloadSchema = z.object({
  projectId: uuidV7Schema,
  fileId: uuidV7Schema,
  revision: z.number().int().positive(),
});

export type FileContentIndexRequest = z.infer<typeof payloadSchema>;

const resultSchema = z.object({
  outcome: z.enum(["indexed", "cleared", "skipped"]),
});

export type FileContentIndexResult = z.infer<typeof resultSchema>;

export const readStoredFileContentIndexRequest = createStoredReader<
  StoredOutboxPayloadColumns,
  FileContentIndexRequest,
  1
>({
  current: 1,
  byVersion: {
    1: (columns) => payloadSchema.safeParse(columns.payloadJson),
  },
});

export const readStoredFileContentIndexResult = createStoredReader<
  StoredOutboxResultColumns,
  FileContentIndexResult,
  1
>({
  current: 1,
  byVersion: {
    1: (columns) => resultSchema.safeParse(columns.resultJson),
  },
});
