import { and, asc, eq, inArray, lte } from "drizzle-orm";
import {
  parseNullableUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { projectFileUploads } from "@scarn/core/lib/db/schema";
import type { ProjectFileUploadRepo } from "../application/project-file-upload-repo";
import type { ProjectFilePath } from "../contracts/project-file-path";
import type { ProjectFileUpload } from "../domain/project-file-upload";

type ProjectFileUploadRow = typeof projectFileUploads.$inferSelect;

const toUpload = (row: ProjectFileUploadRow): ProjectFileUpload => ({
  id: parseUuidV7(row.id),
  projectId: parseUuidV7(row.projectId),
  fileId: parseUuidV7(row.fileId ?? ""),
  path: row.path as ProjectFilePath,
  objectKey: row.objectKey,
  contentType: row.contentType,
  sizeBytes: row.sizeBytes,
  ifRevision: row.ifRevision,
  createdByUserId: parseNullableUuidV7(row.createdByUserId),
  createdByTaskRunId: parseNullableUuidV7(row.createdByTaskRunId),
  createdAt: row.createdAt,
  expiresAt: row.expiresAt,
});

export class DrizzleProjectFileUploadRepo implements ProjectFileUploadRepo {
  async insert(
    upload: ProjectFileUpload,
    dbExecutor?: DbExecutor,
  ): Promise<void> {
    await (dbExecutor ?? getDb()).insert(projectFileUploads).values(upload);
  }

  async lockById(
    tx: DbExecutor,
    projectId: UuidV7,
    id: UuidV7,
  ): Promise<ProjectFileUpload | null> {
    const [row] = await tx
      .select()
      .from(projectFileUploads)
      .where(
        and(
          eq(projectFileUploads.projectId, projectId),
          eq(projectFileUploads.id, id),
        ),
      )
      .for("update");
    return row ? toUpload(row) : null;
  }

  async delete(tx: DbExecutor, id: UuidV7): Promise<void> {
    await tx.delete(projectFileUploads).where(eq(projectFileUploads.id, id));
  }

  async lockExpired(
    tx: DbExecutor,
    now: Date,
    limit: number,
  ): Promise<ProjectFileUpload[]> {
    const rows = await tx
      .select()
      .from(projectFileUploads)
      .where(lte(projectFileUploads.expiresAt, now))
      .orderBy(asc(projectFileUploads.expiresAt))
      .limit(limit)
      .for("update", { skipLocked: true });
    return rows.map(toUpload);
  }

  async deleteByIds(tx: DbExecutor, ids: readonly UuidV7[]): Promise<void> {
    if (ids.length === 0) {
      return;
    }
    await tx
      .delete(projectFileUploads)
      .where(inArray(projectFileUploads.id, [...ids]));
  }
}
