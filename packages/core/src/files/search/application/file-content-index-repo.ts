import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";

export type FileContentIndexEntry = {
  projectId: UuidV7;
  fileId: UuidV7;
  revision: number;
  content: string;
  indexedAt: Date;
};

/** The indexed text of project files, for content search. */
export interface FileContentIndexRepo {
  /**
   * Stores `entry` when the file is still at `entry.revision` and nothing
   * newer is indexed, so a late or repeated message never replaces newer
   * content. Returns whether it was stored.
   */
  save(entry: FileContentIndexEntry, dbExecutor?: DbExecutor): Promise<boolean>;

  /** Forgets the file's indexed text, if any. */
  remove(fileId: UuidV7, dbExecutor?: DbExecutor): Promise<void>;

  /** The file's indexed revision, or null when it has none. */
  indexedRevision(
    fileId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<number | null>;
}
