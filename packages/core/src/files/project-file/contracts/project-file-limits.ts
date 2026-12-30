/**
 * A project file: `(project, path) → bytes`, with a stable id that survives
 * moves and renames, a revision that goes up on every write, and who wrote
 * it last. Folders are derived from paths. See
 * `docs/adr/0037-project-files.md`.
 */

/** Technical limits (ADR 0037 decision 9), mirrored in the SDK. */
export const PROJECT_FILE_LIMITS = {
  maxFileSizeBytes: 100 * 1024 * 1024,
  maxPathLength: 512,
  listPageSize: 200,
  maxCallsPerTaskRun: 2_000,
  maxFilesPerMove: 10_000,
} as const;

export const FILES_ERROR_CODES = {
  invalidPath: "FILES_INVALID_PATH",
  reservedPath: "FILES_RESERVED_PATH",
  alreadyExists: "FILES_ALREADY_EXISTS",
  revisionConflict: "FILES_REVISION_CONFLICT",
  notFound: "FILES_NOT_FOUND",
  fileTooLarge: "FILES_FILE_TOO_LARGE",
  moveTooLarge: "FILES_MOVE_TOO_LARGE",
  projectFull: "FILES_PROJECT_FULL",
  runCallLimit: "FILES_RUN_CALL_LIMIT",
  grantMissing: "FILES_GRANT_MISSING",
  uploadNotFound: "FILES_UPLOAD_NOT_FOUND",
  sizeMismatch: "FILES_SIZE_MISMATCH",
  sourceExpired: "FILES_SOURCE_EXPIRED",
  sourceNotReady: "FILES_SOURCE_NOT_READY",
  saveFailed: "FILES_SAVE_FAILED",
} as const;
