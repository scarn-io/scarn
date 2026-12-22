import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { ProjectFileUpload } from "../domain/project-file-upload";

export type ProjectFileUploadRepo = {
  insert(upload: ProjectFileUpload, dbExecutor?: DbExecutor): Promise<void>;
  /** The upload, locked until the transaction ends, or null. */
  lockById(
    tx: DbExecutor,
    projectId: UuidV7,
    id: UuidV7,
  ): Promise<ProjectFileUpload | null>;
  delete(tx: DbExecutor, id: UuidV7): Promise<void>;
  /**
   * Up to `limit` uploads past `expiresAt`, locked and skipping any another
   * pruner holds. Must run in a transaction.
   */
  lockExpired(
    tx: DbExecutor,
    now: Date,
    limit: number,
  ): Promise<ProjectFileUpload[]>;
  deleteByIds(tx: DbExecutor, ids: readonly UuidV7[]): Promise<void>;
};
