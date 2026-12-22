import type { OutboxHandler } from "@scarn/core/lib/outbox/outbox-handler";
import {
  indexFileContent,
  type IndexFileContentDeps,
} from "../application/index-file-content";
import {
  FILE_CONTENT_INDEX_TOPIC,
  readStoredFileContentIndexRequest,
  readStoredFileContentIndexResult,
  type FileContentIndexRequest,
  type FileContentIndexResult,
} from "../contracts/file-content-index-stored";

/** Reads a written file's bytes after commit and indexes them; replays are safe. */
export const createFileContentIndexOutboxHandler = (
  deps: IndexFileContentDeps,
): OutboxHandler<FileContentIndexRequest, FileContentIndexResult> => ({
  topic: FILE_CONTENT_INDEX_TOPIC,
  schemaVersion: 1,
  payload: readStoredFileContentIndexRequest,
  result: readStoredFileContentIndexResult,
  policy: {
    maxAgeMs: 7 * 24 * 60 * 60 * 1000,
    maxAttempts: 20,
    leaseForMs: 60_000,
    retryOnUnknownOutcome: "always",
    concurrency: 5,
  },
  async send(request) {
    return { kind: "sent", result: await indexFileContent(request, deps) };
  },
});
