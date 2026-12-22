import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { CoreError } from "@scarn/core/lib/errors";
import { CONTENT_TYPE_BY_EXTENSION } from "@scarn/core/tasks/artifact-share/domain/content-response-headers";
import type { ArtifactKind } from "@scarn/core/tasks/task-artifact/contracts/task-artifact-contracts";
import type { ProjectFilePath } from "@scarn/core/files/project-file/domain/project-file-path";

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

const FALLBACK_CONTENT_TYPE = "application/octet-stream";

const extensionOf = (path: string): string | null => {
  const base = path.slice(path.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : null;
};

/**
 * The file's `ArtifactKind`: from its content type when it is specific,
 * else from its extension. `video/*` → `video`, `image/*` → `image`,
 * anything else → `generic`. Files are never classified as
 * `playwright-trace`, which needs the archive's contents.
 */
export const inferKind = (
  path: string,
  contentType: string | null | undefined,
): ArtifactKind => {
  const stored = contentType?.split(";")[0]?.trim().toLowerCase();
  const extension = extensionOf(path);
  const mediaType =
    stored && stored !== FALLBACK_CONTENT_TYPE
      ? stored
      : extension
        ? (CONTENT_TYPE_BY_EXTENSION[extension] ?? "")
        : "";
  if (mediaType.startsWith("video/")) return "video";
  if (mediaType.startsWith("image/")) return "image";
  return "generic";
};

/** A write would replace an existing file without an overwrite grant. */
export class FilesAlreadyExistsError extends CoreError {
  constructor(path: string) {
    super({
      code: FILES_ERROR_CODES.alreadyExists,
      message: `A file already exists at ${JSON.stringify(path)}, and this write may only create new files`,
      status: 409,
      meta: { path },
    });
  }
}

/** The file isn't at the revision the caller expected. */
export class FilesRevisionConflictError extends CoreError {
  constructor(path: string, expected: number, actual: number) {
    super({
      code: FILES_ERROR_CODES.revisionConflict,
      message:
        expected === 0
          ? `A file already exists at ${JSON.stringify(path)} (revision ${String(actual)}), but ifRevision 0 asks to create it`
          : actual === 0
            ? `No file exists at ${JSON.stringify(path)}, but ifRevision ${String(expected)} expects one`
            : `The file at ${JSON.stringify(path)} is at revision ${String(actual)}, not ${String(expected)}`,
      status: 409,
      meta: { path, expected, actual },
    });
  }
}

export class FilesNotFoundError extends CoreError {
  constructor(pathOrId: string) {
    super({
      code: FILES_ERROR_CODES.notFound,
      message: `No file or folder at ${JSON.stringify(pathOrId)}`,
      status: 404,
      meta: { path: pathOrId },
    });
  }
}

/** The upload doesn't exist, has expired, or was already recorded. */
export class FilesUploadNotFoundError extends CoreError {
  constructor(uploadId: string) {
    super({
      code: FILES_ERROR_CODES.uploadNotFound,
      message: `File upload ${uploadId} doesn't exist, has expired, or was already recorded`,
      status: 404,
      meta: { uploadId },
    });
  }
}

export class FilesFileTooLargeError extends CoreError {
  constructor(sizeBytes: number) {
    super({
      code: FILES_ERROR_CODES.fileTooLarge,
      message: `A file may be at most ${String(PROJECT_FILE_LIMITS.maxFileSizeBytes)} bytes; this one is ${String(sizeBytes)}`,
      status: 413,
      meta: { sizeBytes, limit: PROJECT_FILE_LIMITS.maxFileSizeBytes },
    });
  }
}

export class FilesProjectFullError extends CoreError {
  constructor(current: number, limit: number) {
    super({
      code: FILES_ERROR_CODES.projectFull,
      message: `The project's Files area is full: it holds ${String(current)} of ${String(limit)} files`,
      status: 409,
      meta: { current, limit },
    });
  }
}

export class FilesMoveTooLargeError extends CoreError {
  constructor(limit: number) {
    super({
      code: FILES_ERROR_CODES.moveTooLarge,
      message: `A move may take at most ${String(limit)} files; this one takes more`,
      status: 422,
      meta: { limit },
    });
  }
}

/** The run has made as many Files calls as one attempt may. */
export class FilesRunCallLimitError extends CoreError {
  constructor(limit: number) {
    super({
      code: FILES_ERROR_CODES.runCallLimit,
      message: `This run has made its ${String(limit)} file calls; a run may make at most ${String(limit)} per attempt`,
      status: 429,
      meta: { limit },
    });
  }
}

/** The uploaded object is missing, or isn't the size the caller recorded. */
export class FilesSizeMismatchError extends CoreError {
  constructor(path: string, expected: number, actual: number | null) {
    super({
      code: FILES_ERROR_CODES.sizeMismatch,
      message:
        actual === null
          ? `Nothing was uploaded for ${JSON.stringify(path)}`
          : `The upload for ${JSON.stringify(path)} is ${String(actual)} bytes, not ${String(expected)}`,
      status: 422,
      meta: { path, expected, actual },
    });
  }
}

/** The run output to save has expired: its bytes are gone. */
export class FilesSourceExpiredError extends CoreError {
  constructor(sourceId: string) {
    super({
      code: FILES_ERROR_CODES.sourceExpired,
      message: `Run output ${sourceId} has expired; its bytes are gone and it can't be saved to Files`,
      status: 410,
      meta: { sourceId },
    });
  }
}

/** The bundle to save is still being written, or failed. */
export class FilesSourceNotReadyError extends CoreError {
  constructor(sourceId: string, status: string) {
    super({
      code: FILES_ERROR_CODES.sourceNotReady,
      message: `Bundle ${sourceId} is ${status}, not ready, so it can't be saved to Files`,
      status: 409,
      meta: { sourceId, status },
    });
  }
}

export const assertFileSizeAllowed = (sizeBytes: number): void => {
  if (sizeBytes > PROJECT_FILE_LIMITS.maxFileSizeBytes) {
    throw new FilesFileTooLargeError(sizeBytes);
  }
};

export type ProjectFileProps = {
  id: UuidV7;
  projectId: UuidV7;
  path: ProjectFilePath;
  revision: number;
  objectKey: string;
  sizeBytes: number;
  contentType: string;
  kind: ArtifactKind;
  updatedByUserId: UuidV7 | null;
  updatedByTaskRunId: UuidV7 | null;
  createdAt: Date;
  updatedAt: Date;
};

export class ProjectFileEntity {
  readonly id: UuidV7;
  readonly projectId: UuidV7;
  readonly path: ProjectFilePath;
  readonly revision: number;
  readonly objectKey: string;
  readonly sizeBytes: number;
  readonly contentType: string;
  readonly kind: ArtifactKind;
  readonly updatedByUserId: UuidV7 | null;
  readonly updatedByTaskRunId: UuidV7 | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;

  private constructor(props: ProjectFileProps) {
    this.id = props.id;
    this.projectId = props.projectId;
    this.path = props.path;
    this.revision = props.revision;
    this.objectKey = props.objectKey;
    this.sizeBytes = props.sizeBytes;
    this.contentType = props.contentType;
    this.kind = props.kind;
    this.updatedByUserId = props.updatedByUserId;
    this.updatedByTaskRunId = props.updatedByTaskRunId;
    this.createdAt = props.createdAt;
    this.updatedAt = props.updatedAt;
  }

  static rehydrate(props: ProjectFileProps): ProjectFileEntity {
    return new ProjectFileEntity(props);
  }
}

/** The object key for one upload of a file: `files/<projectId>/<fileId>/<uploadId>`. */
export const projectFileObjectKey = (
  projectId: string,
  fileId: string,
  uploadId: string,
): string => `files/${projectId}/${fileId}/${uploadId}`;

/** Every object of a project's files, for deleting them all. */
export const projectFilesObjectPrefix = (projectId: string): string =>
  `files/${projectId}/`;

/** The stored content type: the caller's, else the object's, else from the extension. */
export const resolveContentType = (
  path: string,
  ...candidates: (string | null | undefined)[]
): string => {
  const given = candidates.find(
    (candidate) =>
      candidate !== undefined && candidate !== null && candidate !== "",
  );
  if (given) {
    return given;
  }
  const extension = extensionOf(path);
  return (
    (extension ? CONTENT_TYPE_BY_EXTENSION[extension] : undefined) ??
    FALLBACK_CONTENT_TYPE
  );
};

/**
 * Throws `FILES_REVISION_CONFLICT` unless the file is at `ifRevision`.
 * `ifRevision: 0` means the file must not exist; omitted means any revision.
 */
export const assertRevisionMatches = (
  path: string,
  existing: Pick<ProjectFileEntity, "revision"> | null,
  ifRevision: number | undefined,
): void => {
  if (ifRevision === undefined) {
    return;
  }
  const actual = existing?.revision ?? 0;
  if (actual !== ifRevision) {
    throw new FilesRevisionConflictError(path, ifRevision, actual);
  }
};

export type ProjectFileWriteIntent = {
  path: string;
  /** True for people, and for steps whose write grant has `overwrite: true`. */
  overwrite: boolean;
  ifRevision?: number | undefined;
};

/**
 * The overwrite rule (ADR 0037 decisions 6 and 7): `ifRevision` must match,
 * and an existing file may only be replaced when the caller may overwrite.
 */
export const assertMayWrite = (
  existing: Pick<ProjectFileEntity, "revision"> | null,
  write: ProjectFileWriteIntent,
): void => {
  assertRevisionMatches(write.path, existing, write.ifRevision);
  if (existing !== null && !write.overwrite) {
    throw new FilesAlreadyExistsError(write.path);
  }
};
