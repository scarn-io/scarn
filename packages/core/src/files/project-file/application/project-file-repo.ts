import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { ArtifactKind } from "@scarn/core/tasks/task-artifact/contracts/task-artifact-contracts";
import type { ProjectFileEntity } from "../domain/project-file";
import type {
  ProjectFilePath,
  ProjectFolderPath,
} from "../contracts/project-file-path";

/**
 * `name`: folders first, then by name in byte order. `modified`: folders
 * first, then newest last modified first, ties by name.
 */
export type ProjectFileListSort = "name" | "modified";

/** Where a page ends: the last entry's sort key. */
export type ProjectFileListCursor = {
  type: "folder" | "file";
  name: string;
  updatedAt: Date;
};

export type ProjectFolderSummary = {
  type: "folder";
  name: string;
  path: ProjectFolderPath;
  /** The newest `updatedAt` of any file under the folder. */
  updatedAt: Date;
  fileCount: number;
  sizeBytes: number;
};

export type ProjectFileListItem = {
  type: "file";
  name: string;
  file: ProjectFileEntity;
};

export type ProjectFolderEntry = ProjectFolderSummary | ProjectFileListItem;

export type ProjectFolderPage = {
  items: ProjectFolderEntry[];
  /** The last entry's cursor when there may be more, else null. */
  nextAfter: ProjectFileListCursor | null;
};

export type ProjectFileWrite = {
  projectId: UuidV7;
  path: ProjectFilePath;
  /** The id a new file gets; ignored when the path already has a file. */
  newFileId: UuidV7;
  objectKey: string;
  sizeBytes: number;
  contentType: string;
  kind: ArtifactKind;
  overwrite: boolean;
  ifRevision?: number | undefined;
  /** The project's file cap, checked when the write creates a file; null for none. */
  maxFiles: number | null;
  updatedByUserId: UuidV7 | null;
  updatedByTaskRunId: UuidV7 | null;
  now: Date;
};

export type ProjectFileWriteResult = {
  file: ProjectFileEntity;
  /** The file this write replaced, whose object the caller deletes after commit. */
  replaced: { objectKey: string; sizeBytes: number } | null;
};

export type ProjectFileMoved = {
  id: UuidV7;
  from: ProjectFilePath;
  to: ProjectFilePath;
};

export type ProjectFilesUsage = { files: number; bytes: number };

export type ProjectFileRepo = {
  findByPath(
    projectId: UuidV7,
    path: ProjectFilePath,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectFileEntity | null>;
  findById(
    projectId: UuidV7,
    id: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectFileEntity | null>;
  /**
   * The folder's direct files and subfolders, one page in `sort` order after
   * `after`. Each subfolder carries its newest `updatedAt`, file count and
   * total size.
   */
  listFolder(
    projectId: UuidV7,
    folder: ProjectFolderPath,
    options: {
      after?: ProjectFileListCursor | undefined;
      limit: number;
      sort: ProjectFileListSort;
      /** Only entries whose name contains this, ignoring case. */
      q?: string | undefined;
      /** Only files of this kind; folders are left out. */
      kind?: ArtifactKind | undefined;
    },
    dbExecutor?: DbExecutor,
  ): Promise<ProjectFolderPage>;
  /**
   * Creates or replaces the file at `path`. Locks the path, then applies
   * the overwrite rule and `ifRevision` (throwing `FILES_ALREADY_EXISTS` or
   * `FILES_REVISION_CONFLICT`), and `maxFiles` when it creates a file
   * (`FILES_PROJECT_FULL`). Must run in a transaction.
   */
  upsertWrite(
    tx: DbExecutor,
    write: ProjectFileWrite,
  ): Promise<ProjectFileWriteResult>;
  /**
   * Moves the file at `from`, or every file under the folder `from`, to the
   * same place under `to`. Throws `FILES_ALREADY_EXISTS` and moves nothing
   * when any destination is taken. Keeps ids, bytes and `updatedAt`.
   * Returns nothing when `from` holds no files. Throws
   * `FILES_MOVE_TOO_LARGE` when more than `maxFiles` would move. Must run in
   * a transaction.
   */
  movePrefix(
    tx: DbExecutor,
    projectId: UuidV7,
    from: ProjectFilePath | ProjectFolderPath,
    to: ProjectFilePath | ProjectFolderPath,
    maxFiles: number,
  ): Promise<ProjectFileMoved[]>;
  /** Deletes the files at `paths` and returns the ones that existed. */
  deleteByPaths(
    tx: DbExecutor,
    projectId: UuidV7,
    paths: readonly ProjectFilePath[],
  ): Promise<ProjectFileEntity[]>;
  usageByProject(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectFilesUsage>;
};
