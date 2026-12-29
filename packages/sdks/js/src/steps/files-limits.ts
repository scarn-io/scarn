/**
 * The project Files limits, error codes and path rules, as `context.files`
 * and `createFakeFiles` apply them before a call leaves the step. They copy
 * the server's (`@scarn/core` `project-file.ts` and `project-file-path.ts`,
 * ADR 0037), which stays the authority; a core test keeps the two equal.
 */
export const PROJECT_FILE_LIMITS = {
  maxFileSizeBytes: 100 * 1024 * 1024,
  maxPathLength: 512,
  listPageSize: 200,
  maxCallsPerTaskRun: 2_000,
  maxFilesPerMove: 10_000,
} as const;

/** The codes a files call can fail with, as the API sends them. */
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

/** The read-only view of run outputs; no stored file lives under it. */
export const PROJECT_FILES_RUNS_ROOT = "/runs";

const SEGMENT_PATTERN = /^[A-Za-z0-9._ -]+$/;

const segmentProblem = (segment: string): string | null => {
  if (segment.length === 0) return "has an empty segment";
  if (segment === "." || segment === "..") {
    return `has a ${JSON.stringify(segment)} segment`;
  }
  if (!SEGMENT_PATTERN.test(segment)) {
    return "may only use A-Z, a-z, 0-9, '.', '_', ' ' and '-' in its segments";
  }
  if (segment.startsWith(" ") || segment.endsWith(" ")) {
    return "has a segment starting or ending with a space";
  }
  return null;
};

/** Why `value` isn't a valid file path, ignoring `/runs`; null when it is. */
export const projectFilePathProblem = (value: string): string | null => {
  if (!value.startsWith("/")) return "must start with '/'";
  if (value === "/") return "must name a file, not the root";
  if (value.length > PROJECT_FILE_LIMITS.maxPathLength) {
    return `must be at most ${String(PROJECT_FILE_LIMITS.maxPathLength)} characters`;
  }
  if (value.endsWith("/")) return "must not end with '/'";
  for (const segment of value.slice(1).split("/")) {
    const problem = segmentProblem(segment);
    if (problem !== null) return problem;
  }
  return null;
};

export const isReservedProjectFilePath = (value: string): boolean =>
  value === PROJECT_FILES_RUNS_ROOT ||
  value.startsWith(`${PROJECT_FILES_RUNS_ROOT}/`);

/** A path a file may be stored at: absolute, valid segments, not under `/runs`. */
export const isProjectFilePath = (value: string): boolean =>
  projectFilePathProblem(value) === null && !isReservedProjectFilePath(value);

/** A folder a files grant may name: `/`, or a valid path outside `/runs`. */
export const isProjectFolderPath = (value: string): boolean =>
  value === "/" || isProjectFilePath(value);

/** True when `path` is `folder` itself or anywhere below it. `/` holds everything. */
export const isUnderFolder = (path: string, folder: string): boolean =>
  folder === "/" || path === folder || path.startsWith(`${folder}/`);

/** What a call asks of the grants; `overwrite` is a write that replaces a file. */
export type FilesAction = "read" | "write" | "overwrite" | "delete";

type FilesGrantShape = {
  readonly action: "read" | "write" | "delete";
  readonly path: string;
  readonly overwrite?: boolean | undefined;
};

const grantAllows = (grant: FilesGrantShape, action: FilesAction): boolean => {
  switch (grant.action) {
    case "delete":
      return true;
    case "write":
      return (
        action === "read" ||
        action === "write" ||
        (action === "overwrite" && grant.overwrite === true)
      );
    case "read":
      return action === "read";
  }
};

/**
 * True when `grants` cover `action` on `path`, each grant covering its
 * folder and everything below. `write` implies `read`; `delete` implies
 * `write` with `overwrite`.
 */
export const filesGrantsCover = (
  grants: readonly FilesGrantShape[],
  action: FilesAction,
  path: string,
): boolean =>
  grants.some(
    (grant) => isUnderFolder(path, grant.path) && grantAllows(grant, action),
  );
