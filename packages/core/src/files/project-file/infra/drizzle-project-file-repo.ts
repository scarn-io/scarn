import { and, eq, inArray, sql } from "drizzle-orm";
import {
  parseNullableUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { projectFiles } from "@scarn/core/lib/db/schema";
import { isUniqueViolation } from "@scarn/core/lib/db/unique-violation";
import { CoreValidationError } from "@scarn/core/lib/errors";
import type { ArtifactKind } from "@scarn/core/tasks/task-artifact/contracts/task-artifact-contracts";
import type {
  ProjectFileListCursor,
  ProjectFileListSort,
  ProjectFileMoved,
  ProjectFileRepo,
  ProjectFilesUsage,
  ProjectFileWrite,
  ProjectFileWriteResult,
  ProjectFolderPage,
} from "../application/project-file-repo";
import {
  assertMayWrite,
  FilesAlreadyExistsError,
  FilesMoveTooLargeError,
  FilesProjectFullError,
  ProjectFileEntity,
} from "../domain/project-file";
import { FILES_ERROR_CODES } from "../contracts/project-file-limits";
import {
  isUnderFolder,
  type ProjectFilePath,
  type ProjectFolderPath,
} from "../contracts/project-file-path";
import {
  escapeLikePattern,
  listProjectFolder,
} from "./drizzle-project-folder-listing";

type ProjectFileRow = typeof projectFiles.$inferSelect;

const pathLockId = (projectId: UuidV7, path: string): string =>
  JSON.stringify(["project-file", projectId, path]);

const projectLockId = (projectId: UuidV7): string =>
  JSON.stringify(["project-files", projectId]);

export const projectFileRowToEntity = (
  row: ProjectFileRow,
): ProjectFileEntity =>
  ProjectFileEntity.rehydrate({
    id: parseUuidV7(row.id),
    projectId: parseUuidV7(row.projectId),
    path: row.path as ProjectFilePath,
    revision: row.revision,
    objectKey: row.objectKey,
    sizeBytes: row.sizeBytes,
    contentType: row.contentType,
    kind: row.kind as ArtifactKind,
    updatedByUserId: parseNullableUuidV7(row.updatedByUserId),
    updatedByTaskRunId: parseNullableUuidV7(row.updatedByTaskRunId),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });

/** Turns a unique-index race on `(project_id, path)` into `FILES_ALREADY_EXISTS`. */
const refuseTakenPath = async <T>(
  path: string,
  run: () => Promise<T>,
): Promise<T> => {
  try {
    return await run();
  } catch (error) {
    if (isUniqueViolation(error as Error)) {
      throw new FilesAlreadyExistsError(path);
    }
    throw error;
  }
};

export class DrizzleProjectFileRepo implements ProjectFileRepo {
  async findByPath(
    projectId: UuidV7,
    path: ProjectFilePath,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectFileEntity | null> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select()
      .from(projectFiles)
      .where(
        and(eq(projectFiles.projectId, projectId), eq(projectFiles.path, path)),
      )
      .limit(1);
    return row ? projectFileRowToEntity(row) : null;
  }

  async findById(
    projectId: UuidV7,
    id: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectFileEntity | null> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select()
      .from(projectFiles)
      .where(
        and(eq(projectFiles.projectId, projectId), eq(projectFiles.id, id)),
      )
      .limit(1);
    return row ? projectFileRowToEntity(row) : null;
  }

  async listFolder(
    projectId: UuidV7,
    folder: ProjectFolderPath,
    options: {
      after?: ProjectFileListCursor | undefined;
      limit: number;
      sort: ProjectFileListSort;
      q?: string | undefined;
      kind?: ArtifactKind | undefined;
    },
    dbExecutor?: DbExecutor,
  ): Promise<ProjectFolderPage> {
    return listProjectFolder(dbExecutor ?? getDb(), projectId, folder, options);
  }

  async upsertWrite(
    tx: DbExecutor,
    write: ProjectFileWrite,
  ): Promise<ProjectFileWriteResult> {
    const { projectId, path, now } = write;
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${pathLockId(projectId, path)}, 0))`,
    );
    const [existingRow] = await tx
      .select()
      .from(projectFiles)
      .where(
        and(eq(projectFiles.projectId, projectId), eq(projectFiles.path, path)),
      )
      .for("update");
    const existing = existingRow ? projectFileRowToEntity(existingRow) : null;
    assertMayWrite(existing, {
      path,
      overwrite: write.overwrite,
      ifRevision: write.ifRevision,
    });

    const fields = {
      objectKey: write.objectKey,
      sizeBytes: write.sizeBytes,
      contentType: write.contentType,
      kind: write.kind,
      updatedByUserId: write.updatedByUserId,
      updatedByTaskRunId: write.updatedByTaskRunId,
      updatedAt: now,
    };
    if (existing) {
      const [row] = await tx
        .update(projectFiles)
        .set({ ...fields, revision: existing.revision + 1 })
        .where(eq(projectFiles.id, existing.id))
        .returning();
      if (!row) {
        throw new Error(`Project file ${existing.id} vanished under its lock`);
      }
      return {
        file: projectFileRowToEntity(row),
        replaced: {
          objectKey: existing.objectKey,
          sizeBytes: existing.sizeBytes,
        },
      };
    }
    if (write.maxFiles !== null) {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${projectLockId(projectId)}, 0))`,
      );
      const { files } = await this.usageByProject(projectId, tx);
      if (files + 1 > write.maxFiles) {
        throw new FilesProjectFullError(files, write.maxFiles);
      }
    }
    const [row] = await refuseTakenPath(path, () =>
      tx
        .insert(projectFiles)
        .values({
          ...fields,
          id: write.newFileId,
          projectId,
          path,
          revision: 1,
          createdAt: now,
        })
        .returning(),
    );
    if (!row) {
      throw new Error(`Inserting project file ${path} returned no row`);
    }
    return { file: projectFileRowToEntity(row), replaced: null };
  }

  async movePrefix(
    tx: DbExecutor,
    projectId: UuidV7,
    from: ProjectFilePath | ProjectFolderPath,
    to: ProjectFilePath | ProjectFolderPath,
    maxFiles: number,
  ): Promise<ProjectFileMoved[]> {
    if (from === to) {
      return [];
    }
    if (from === "/" || to === "/" || isUnderFolder(to, from)) {
      throw new CoreValidationError(
        `Cannot move ${JSON.stringify(from)} into ${JSON.stringify(to)}`,
        FILES_ERROR_CODES.invalidPath,
        { from, to },
      );
    }
    const moving = await tx
      .select({ id: projectFiles.id, path: projectFiles.path })
      .from(projectFiles)
      .where(
        and(
          eq(projectFiles.projectId, projectId),
          sql`(${projectFiles.path} = ${from} or ${projectFiles.path} like ${`${escapeLikePattern(from)}/%`})`,
        ),
      )
      .limit(maxFiles + 1)
      .for("update");
    if (moving.length === 0) {
      return [];
    }
    if (moving.length > maxFiles) {
      throw new FilesMoveTooLargeError(maxFiles);
    }
    const moves: ProjectFileMoved[] = moving.map((row) => ({
      id: parseUuidV7(row.id),
      from: row.path as ProjectFilePath,
      to: `${to}${row.path.slice(from.length)}` as ProjectFilePath,
    }));
    const [taken] = await tx
      .select({ path: projectFiles.path })
      .from(projectFiles)
      .where(
        and(
          eq(projectFiles.projectId, projectId),
          inArray(
            projectFiles.path,
            moves.map((move) => move.to),
          ),
        ),
      )
      .limit(1);
    if (taken) {
      throw new FilesAlreadyExistsError(taken.path);
    }
    await refuseTakenPath(to, () =>
      tx
        .update(projectFiles)
        .set({
          path: sql`${to}::text || substr(${projectFiles.path}, ${from.length + 1})`,
          updatedAt: sql`${projectFiles.updatedAt}`,
        })
        .where(
          and(
            eq(projectFiles.projectId, projectId),
            inArray(
              projectFiles.id,
              moves.map((move) => move.id),
            ),
          ),
        ),
    );
    return moves;
  }

  async deleteByPaths(
    tx: DbExecutor,
    projectId: UuidV7,
    paths: readonly ProjectFilePath[],
  ): Promise<ProjectFileEntity[]> {
    if (paths.length === 0) {
      return [];
    }
    const rows = await tx
      .delete(projectFiles)
      .where(
        and(
          eq(projectFiles.projectId, projectId),
          inArray(projectFiles.path, [...paths]),
        ),
      )
      .returning();
    return rows.map(projectFileRowToEntity);
  }

  async usageByProject(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectFilesUsage> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select({
        files: sql<number>`count(*)::int`,
        bytes: sql<string>`coalesce(sum(${projectFiles.sizeBytes}), 0)::bigint`,
      })
      .from(projectFiles)
      .where(eq(projectFiles.projectId, projectId));
    return { files: row?.files ?? 0, bytes: Number(row?.bytes ?? 0) };
  }
}
