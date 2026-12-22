import { and, eq, gt, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { noopLogger, type Logger } from "@scarn/observability/logging";
import {
  createUuidV7,
  parseUuidV7,
  parseNullableUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { projectStoreEntries, projects } from "@scarn/core/lib/db/schema";
import { readRowsSkippingUnreadable } from "@scarn/core/lib/db/stored-json";
import { PersistenceError } from "@scarn/core/lib/errors";
import type {
  StoreBytesFreed,
  StoreEntryPage,
  StoreEntryRepo,
  StoreNamespaceUsage,
  StoreUsage,
  StoreWrite,
  StoreWriteBatch,
  StoreWriteOutcome,
} from "../application/store-entry-repo";
import { readStoredStoreEntryValue } from "../contracts/store-entry-value-stored";
import {
  STORE_ERROR_CODES,
  StoreEntryEntity,
  StoreProjectFullError,
  type StoreKey,
  type StoreNamespace,
  type StoreWriteRefusal,
} from "../domain/store-entry";

type StoreEntryRow = typeof projectStoreEntries.$inferSelect;

const keyLockId = (
  projectId: UuidV7,
  namespace: StoreNamespace,
  key: StoreKey,
): string => JSON.stringify(["store-entry", projectId, namespace, key]);

const projectLockId = (projectId: UuidV7): string =>
  JSON.stringify(["store-project", projectId]);

const compareKeys = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;

const liveAt = (now: Date): SQL | undefined =>
  or(
    isNull(projectStoreEntries.expiresAt),
    gt(projectStoreEntries.expiresAt, now),
  );

const keyInByteOrder = sql`${projectStoreEntries.key} collate "C"`;

const escapeLikePattern = (value: string): string =>
  value.replace(/[\\%_]/g, (match) => `\\${match}`);

const isLive = (row: Pick<StoreEntryRow, "expiresAt">, now: Date): boolean =>
  row.expiresAt === null || row.expiresAt.getTime() > now.getTime();

/**
 * Locks each id with a transaction-scoped advisory lock, one after another
 * in the order given. `unnest` yields an array's elements in order.
 */
const lockInOrder = async (
  tx: DbExecutor,
  lockIds: readonly string[],
): Promise<void> => {
  if (lockIds.length === 0) {
    return;
  }
  await tx.execute(
    sql`select count(pg_advisory_xact_lock(hashtextextended(lock_id, 0))) from unnest(${sql.param(lockIds)}::text[]) as lock_id`,
  );
};

const refusesWrite = (
  write: StoreWrite,
  existingVersion: number | null,
): boolean => {
  if (write.ifVersion === undefined) {
    return false;
  }
  return write.ifVersion === 0
    ? existingVersion !== null
    : existingVersion !== write.ifVersion;
};

export class DrizzleStoreEntryRepo implements StoreEntryRepo {
  constructor(private readonly logger: Logger = noopLogger) {}

  private toEntity(row: StoreEntryRow): StoreEntryEntity {
    const value = readStoredStoreEntryValue(row.valueJson);
    if (!value.success) {
      throw new PersistenceError(
        `Store entry ${row.id} has an unreadable value: ${value.reason}`,
        "STORE_ENTRY_UNREADABLE",
      );
    }
    return this.rowToEntity(row, value.value);
  }

  private rowToEntity(
    row: StoreEntryRow,
    value: StoreEntryEntity["value"],
  ): StoreEntryEntity {
    return StoreEntryEntity.rehydrate({
      id: parseUuidV7(row.id),
      projectId: parseUuidV7(row.projectId),
      namespace: row.namespace as StoreNamespace,
      key: row.key as StoreKey,
      value,
      version: row.version,
      sizeBytes: row.sizeBytes,
      expiresAt: row.expiresAt,
      updatedByUserId: parseNullableUuidV7(row.updatedByUserId),
      updatedByTaskRunId: parseNullableUuidV7(row.updatedByTaskRunId),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    });
  }

  async get(
    projectId: UuidV7,
    namespace: StoreNamespace,
    key: StoreKey,
    now: Date,
    dbExecutor?: DbExecutor,
  ): Promise<StoreEntryEntity | null> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select()
      .from(projectStoreEntries)
      .where(
        and(
          eq(projectStoreEntries.projectId, projectId),
          eq(projectStoreEntries.namespace, namespace),
          eq(projectStoreEntries.key, key),
          liveAt(now),
        ),
      )
      .limit(1);
    return row ? this.toEntity(row) : null;
  }

  async list(
    projectId: UuidV7,
    namespace: StoreNamespace,
    options: {
      prefix?: string | undefined;
      after?: string | undefined;
      limit: number;
      now: Date;
    },
    dbExecutor?: DbExecutor,
  ): Promise<StoreEntryPage> {
    const db = dbExecutor ?? getDb();
    const { prefix, after, limit, now } = options;
    const rows = await db
      .select()
      .from(projectStoreEntries)
      .where(
        and(
          eq(projectStoreEntries.projectId, projectId),
          eq(projectStoreEntries.namespace, namespace),
          liveAt(now),
          prefix
            ? sql`${projectStoreEntries.key} like ${`${escapeLikePattern(prefix)}%`}`
            : undefined,
          after !== undefined ? sql`${keyInByteOrder} > ${after}` : undefined,
        ),
      )
      .orderBy(keyInByteOrder)
      .limit(limit + 1);
    const pageRows = rows.slice(0, limit);
    const items = readRowsSkippingUnreadable(
      pageRows,
      (row) => {
        const value = readStoredStoreEntryValue(row.valueJson);
        return value.success
          ? { success: true, value: this.rowToEntity(row, value.value) }
          : value;
      },
      this.logger,
      (row) => ({
        table: "project_store_entries",
        id: row.id,
        projectId: row.projectId,
      }),
    );
    const last = pageRows.at(-1);
    return {
      items,
      nextAfter: rows.length > limit && last ? (last.key as StoreKey) : null,
    };
  }

  async applyWrites(
    tx: DbExecutor,
    batch: StoreWriteBatch,
  ): Promise<StoreWriteOutcome> {
    const { projectId, namespace, now } = batch;
    const writes = [...batch.writes].sort((a, b) => compareKeys(a.key, b.key));
    if (writes.length === 0) {
      return { ok: true, written: [], delta: { entries: 0, bytes: 0 } };
    }
    await lockInOrder(
      tx,
      writes.map((write) => keyLockId(projectId, namespace, write.key)),
    );

    const existingRows = await tx
      .select()
      .from(projectStoreEntries)
      .where(
        and(
          eq(projectStoreEntries.projectId, projectId),
          eq(projectStoreEntries.namespace, namespace),
          inArray(
            projectStoreEntries.key,
            writes.map((write) => write.key),
          ),
        ),
      )
      .for("update");
    const existingByKey = new Map(existingRows.map((row) => [row.key, row]));

    const conflicts: StoreWriteRefusal[] = writes.flatMap((write) => {
      const existing = existingByKey.get(write.key);
      const liveVersion =
        existing && isLive(existing, now) ? existing.version : null;
      return refusesWrite(write, liveVersion)
        ? [{ key: write.key, code: STORE_ERROR_CODES.versionConflict }]
        : [];
    });
    if (conflicts.length > 0) {
      return { ok: false, conflicts };
    }

    let entries = 0;
    let bytes = 0;
    for (const write of writes) {
      const existing = existingByKey.get(write.key);
      const wasLive = existing !== undefined && isLive(existing, now);
      if (write.kind === "set") {
        entries += wasLive ? 0 : 1;
        bytes += write.sizeBytes - (existing?.sizeBytes ?? 0);
      } else {
        entries -= wasLive ? 1 : 0;
        bytes -= existing?.sizeBytes ?? 0;
      }
    }

    if (batch.maxEntries !== null && entries > 0) {
      await lockInOrder(tx, [projectLockId(projectId)]);
      const usage = await this.usageByProject(projectId, now, tx);
      if (usage.entries + entries > batch.maxEntries) {
        throw new StoreProjectFullError(usage.entries, batch.maxEntries);
      }
    }

    const deletedKeys = writes
      .filter((write) => write.kind === "delete")
      .map((write) => write.key)
      .filter((key) => existingByKey.has(key));
    if (deletedKeys.length > 0) {
      await tx
        .delete(projectStoreEntries)
        .where(
          and(
            eq(projectStoreEntries.projectId, projectId),
            eq(projectStoreEntries.namespace, namespace),
            inArray(projectStoreEntries.key, deletedKeys),
          ),
        );
    }

    const sets = writes.filter((write) => write.kind === "set");
    if (sets.length === 0) {
      return { ok: true, written: [], delta: { entries, bytes } };
    }
    const written = await tx
      .insert(projectStoreEntries)
      .values(
        sets.map((write) => ({
          id: createUuidV7(),
          projectId,
          namespace,
          key: write.key,
          valueJson: sql`${JSON.stringify(write.value)}::jsonb`,
          version: (existingByKey.get(write.key)?.version ?? 0) + 1,
          sizeBytes: write.sizeBytes,
          expiresAt: write.expiresAt,
          updatedByUserId: batch.updatedByUserId,
          updatedByTaskRunId: batch.updatedByTaskRunId,
          createdAt: now,
          updatedAt: now,
        })),
      )
      .onConflictDoUpdate({
        target: [
          projectStoreEntries.projectId,
          projectStoreEntries.namespace,
          projectStoreEntries.key,
        ],
        set: {
          valueJson: sql`excluded.value_json`,
          version: sql`excluded.version`,
          sizeBytes: sql`excluded.size_bytes`,
          expiresAt: sql`excluded.expires_at`,
          updatedByUserId: sql`excluded.updated_by_user_id`,
          updatedByTaskRunId: sql`excluded.updated_by_task_run_id`,
          updatedAt: sql`excluded.updated_at`,
        },
      })
      .returning();

    return {
      ok: true,
      written: written
        .map((row) => this.toEntity(row))
        .sort((a, b) => compareKeys(a.key, b.key)),
      delta: { entries, bytes },
    };
  }

  async usageByProject(
    projectId: UuidV7,
    now: Date,
    dbExecutor?: DbExecutor,
  ): Promise<StoreUsage> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select({
        entries: sql<number>`count(*)::int`,
        bytes: sql<string>`coalesce(sum(${projectStoreEntries.sizeBytes}), 0)::bigint`,
      })
      .from(projectStoreEntries)
      .where(and(eq(projectStoreEntries.projectId, projectId), liveAt(now)));
    return {
      entries: row?.entries ?? 0,
      bytes: Number(row?.bytes ?? 0),
    };
  }

  async listNamespaces(
    projectId: UuidV7,
    now: Date,
    dbExecutor?: DbExecutor,
  ): Promise<StoreNamespaceUsage[]> {
    const db = dbExecutor ?? getDb();
    const namespaceInByteOrder = sql`${projectStoreEntries.namespace} collate "C"`;
    const rows = await db
      .select({
        namespace: projectStoreEntries.namespace,
        entries: sql<number>`count(*)::int`,
        bytes: sql<string>`coalesce(sum(${projectStoreEntries.sizeBytes}), 0)::bigint`,
      })
      .from(projectStoreEntries)
      .where(and(eq(projectStoreEntries.projectId, projectId), liveAt(now)))
      .groupBy(projectStoreEntries.namespace)
      .orderBy(namespaceInByteOrder);
    return rows.map((row) => ({
      namespace: row.namespace as StoreNamespace,
      entries: row.entries,
      bytes: Number(row.bytes),
    }));
  }

  async deleteExpired(
    now: Date,
    limit: number,
    dbExecutor?: DbExecutor,
  ): Promise<StoreBytesFreed[]> {
    const db = dbExecutor ?? getDb();
    const result = await db.execute<{ org_id: string; bytes: string }>(sql`
      with expired as (
        select ${projectStoreEntries.id} as id
        from ${projectStoreEntries}
        where ${projectStoreEntries.expiresAt} <= ${now.toISOString()}::timestamptz
        order by ${projectStoreEntries.expiresAt}
        limit ${limit}
        for update skip locked
      ),
      deleted as (
        delete from ${projectStoreEntries}
        where ${projectStoreEntries.id} in (select id from expired)
        returning ${projectStoreEntries.projectId} as project_id, ${projectStoreEntries.sizeBytes} as size_bytes
      )
      select ${projects.orgId} as org_id, sum(deleted.size_bytes)::bigint as bytes
      from deleted
      join ${projects} on ${projects.id} = deleted.project_id
      group by ${projects.orgId}
    `);
    return result.rows.map((row) => ({
      orgId: parseUuidV7(row.org_id),
      bytes: Number(row.bytes),
    }));
  }
}
