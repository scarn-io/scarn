import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { ProjectFilePath } from "../contracts/project-file-path";

/**
 * A presigned upload of a file that hasn't been recorded yet (ADR 0037
 * decision 3). Its object key names the file it will create or replace and
 * the upload itself, so recording can check the key and an abandoned
 * upload's object can be deleted without touching the current file.
 */
export type ProjectFileUpload = {
  id: UuidV7;
  projectId: UuidV7;
  /** The file the upload creates (a fresh id) or replaces. */
  fileId: UuidV7;
  path: ProjectFilePath;
  objectKey: string;
  contentType: string | null;
  sizeBytes: number;
  ifRevision: number | null;
  createdByUserId: UuidV7 | null;
  createdByTaskRunId: UuidV7 | null;
  createdAt: Date;
  expiresAt: Date;
};

/** How long the presigned PUT URL is valid. */
export const FILE_UPLOAD_URL_EXPIRES_IN_SECONDS = 900;

/**
 * How long an upload may go unrecorded before the prune deletes its object:
 * the URL's lifetime plus time for a large upload to finish and be recorded.
 */
export const FILE_UPLOAD_RECORD_WINDOW_SECONDS =
  FILE_UPLOAD_URL_EXPIRES_IN_SECONDS + 60 * 60;
