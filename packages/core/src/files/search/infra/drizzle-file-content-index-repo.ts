import { eq, sql } from "drizzle-orm";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { projectFileContents, projectFiles } from "@scarn/core/lib/db/schema";
import type {
  FileContentIndexEntry,
  FileContentIndexRepo,
} from "../application/file-content-index-repo";

export class DrizzleFileContentIndexRepo implements FileContentIndexRepo {
  async save(
    entry: FileContentIndexEntry,
    dbExecutor?: DbExecutor,
  ): Promise<boolean> {
    const db = dbExecutor ?? getDb();
    const result = await db.execute<{ file_id: string }>(sql`
      insert into ${projectFileContents} (file_id, project_id, revision, content, indexed_at)
      select f.id, f.project_id, ${entry.revision}, ${entry.content}, ${entry.indexedAt.toISOString()}::timestamptz
      from ${projectFiles} f
      where f.id = ${entry.fileId}
        and f.project_id = ${entry.projectId}
        and f.revision = ${entry.revision}
      on conflict (file_id) do update
        set revision = excluded.revision,
            content = excluded.content,
            indexed_at = excluded.indexed_at
        where ${projectFileContents.revision} < excluded.revision
      returning file_id
    `);
    return result.rows.length > 0;
  }

  async remove(fileId: UuidV7, dbExecutor?: DbExecutor): Promise<void> {
    const db = dbExecutor ?? getDb();
    await db
      .delete(projectFileContents)
      .where(eq(projectFileContents.fileId, fileId));
  }

  async indexedRevision(
    fileId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<number | null> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select({ revision: projectFileContents.revision })
      .from(projectFileContents)
      .where(eq(projectFileContents.fileId, fileId))
      .limit(1);
    return row?.revision ?? null;
  }
}
