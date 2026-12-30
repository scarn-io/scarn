import { and, asc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { PersistenceError } from "@scarn/core/lib/errors";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { workItems } from "@scarn/core/lib/db/schema";
import { noopLogger, type Logger } from "@scarn/observability/logging";
import type {
  WorkItemFieldOption,
  WorkItemListPage,
  WorkItemListPageOptions,
  WorkItemRepo,
} from "../application/work-item-repo";
import {
  queryWorkItemFieldOptions,
  queryWorkItemListPage,
} from "./work-item-listing-query";
import { queryMaxSourceUpdatedAt } from "./work-item-source-cursor-query";
import { queryWorkItemLabels } from "./work-item-labels-query";
import type { WorkItemEntity } from "../domain/work-item-entity";
import { workItemRowToEntity } from "./work-item-entity-row";
import { WorkItemDescriptionConflict } from "../domain/work-item-description-conflict";
import {
  sourceNewerGuard,
  toWorkItemRow,
  workItemUpsertSet,
} from "./work-item-row";
import {
  loadWorkItemSourceStates,
  setWorkItemStates,
  upsertWorkItemsIfSourceNewerReturningSummaries,
} from "./drizzle-work-item-source-states";
import type {
  SavedWorkItemSummary,
  WorkItemSourceState,
} from "../application/work-item-source-state";
import type { WorkItemId } from "../contracts/work-item-id";
import type { WorkItemPlatform } from "../contracts/work-item-platform";

export class DrizzleWorkItemRepo implements WorkItemRepo {
  constructor(private readonly logger: Logger = noopLogger) {}

  private toEntity(row: typeof workItems.$inferSelect): WorkItemEntity {
    return workItemRowToEntity(row, this.logger);
  }

  async load(
    id: WorkItemId,
    dbExecutor?: DbExecutor,
  ): Promise<WorkItemEntity | null> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select()
      .from(workItems)
      .where(eq(workItems.id, id))
      .limit(1);

    return row ? this.toEntity(row) : null;
  }

  async loadMany(
    ids: WorkItemId[],
    dbExecutor?: DbExecutor,
  ): Promise<WorkItemEntity[]> {
    if (ids.length === 0) {
      return [];
    }

    const db = dbExecutor ?? getDb();
    const rows = await db
      .select()
      .from(workItems)
      .where(inArray(workItems.id, ids));

    return rows.map((row) => this.toEntity(row));
  }

  async listChildren(
    parentWorkItemId: WorkItemId,
    dbExecutor?: DbExecutor,
  ): Promise<WorkItemEntity[]> {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select()
      .from(workItems)
      .where(eq(workItems.parentWorkItemId, parentWorkItemId))
      .orderBy(asc(workItems.createdAt));

    return rows.map((row) => this.toEntity(row));
  }

  async countSpawnedByTask(
    taskId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<number> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(workItems)
      .where(eq(workItems.spawnedByTaskId, taskId));

    return row?.count ?? 0;
  }

  async listPageByProjectId(
    projectId: UuidV7,
    options: WorkItemListPageOptions,
    now: Date,
    dbExecutor?: DbExecutor,
  ): Promise<WorkItemListPage> {
    const db = dbExecutor ?? getDb();
    const { rows, total } = await queryWorkItemListPage(
      db,
      projectId,
      options,
      now,
    );

    return {
      items: rows.map((row) => ({
        workItem: this.toEntity(row.workItem),
        signalScore: row.signalScore,
        latestExecutionStatus: row.latestExecutionStatus,
        awaitingApprovalCount: row.awaitingApprovalCount,
        taskStatusCounts: row.taskStatusCounts,
      })),
      total,
    };
  }

  async listFieldOptions(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<WorkItemFieldOption[]> {
    const db = dbExecutor ?? getDb();

    return await queryWorkItemFieldOptions(db, projectId);
  }

  async listLabels(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<string[]> {
    return await queryWorkItemLabels(dbExecutor ?? getDb(), projectId);
  }

  async loadByPlatformIdentity(
    projectId: UuidV7,
    platform: typeof workItems.$inferSelect.platform,
    sourceIdentity: string,
    dbExecutor?: DbExecutor,
  ): Promise<WorkItemEntity | null> {
    const [workItem] = await this.loadManyByPlatformIdentities(
      [{ projectId, platform, sourceIdentity }],
      dbExecutor,
    );

    return workItem ?? null;
  }

  async loadManyByPlatformIdentities(
    identities: {
      projectId: UuidV7;
      platform: WorkItemPlatform;
      sourceIdentity: string;
    }[],
    dbExecutor?: DbExecutor,
  ): Promise<WorkItemEntity[]> {
    if (identities.length === 0) {
      return [];
    }

    const db = dbExecutor ?? getDb();
    const rows = await db
      .select()
      .from(workItems)
      .where(
        or(
          ...identities.map((identity) =>
            and(
              eq(workItems.platform, identity.platform),
              eq(workItems.platformKey, identity.sourceIdentity),
              eq(workItems.projectId, identity.projectId),
            ),
          ),
        ),
      );

    return rows.map((row) => this.toEntity(row));
  }

  async loadSourceIdentitiesByPlatformIdentities(
    identities: {
      projectId: UuidV7;
      platform: WorkItemPlatform;
      sourceIdentity: string;
    }[],
    dbExecutor?: DbExecutor,
  ): Promise<WorkItemSourceState[]> {
    return await loadWorkItemSourceStates(dbExecutor ?? getDb(), identities);
  }

  async maxSourceUpdatedAt(
    projectId: UuidV7,
    platform: WorkItemPlatform,
    keyPrefix: string,
    dbExecutor?: DbExecutor,
  ): Promise<Date | null> {
    return await queryMaxSourceUpdatedAt(
      dbExecutor ?? getDb(),
      projectId,
      platform,
      keyPrefix,
    );
  }

  async save(
    workItem: WorkItemEntity,
    dbExecutor?: DbExecutor,
  ): Promise<WorkItemEntity> {
    const [savedWorkItem] = await this.upsertMany(
      [workItem],
      "scarn",
      dbExecutor,
    );

    if (!savedWorkItem) {
      throw new PersistenceError(
        `Failed to save work item ${workItem.id}`,
        "WORK_ITEM_SAVE_FAILED",
      );
    }

    return savedWorkItem;
  }

  async create(
    workItem: WorkItemEntity,
    dbExecutor?: DbExecutor,
  ): Promise<WorkItemEntity> {
    const [createdWorkItem] = await this.createMany([workItem], dbExecutor);

    if (!createdWorkItem) {
      throw new PersistenceError(
        `Failed to create work item ${workItem.id}`,
        "WORK_ITEM_CREATE_FAILED",
      );
    }

    return createdWorkItem;
  }

  async createMany(
    workItemEntities: WorkItemEntity[],
    dbExecutor?: DbExecutor,
  ): Promise<WorkItemEntity[]> {
    if (workItemEntities.length === 0) {
      return [];
    }

    const db = dbExecutor ?? getDb();
    const rows = await db
      .insert(workItems)
      .values(workItemEntities.map((workItem) => toWorkItemRow(workItem)))
      .onConflictDoNothing({
        target: [
          workItems.projectId,
          workItems.platform,
          workItems.platformKey,
        ],
      })
      .returning();

    return rows.map((row) => this.toEntity(row));
  }

  async saveMany(
    workItemEntities: WorkItemEntity[],
    dbExecutor?: DbExecutor,
  ): Promise<WorkItemEntity[]> {
    return await this.upsertMany(workItemEntities, "sync", dbExecutor);
  }

  async saveDescription(
    workItem: WorkItemEntity,
    expectedVersion: number,
    dbExecutor?: DbExecutor,
  ): Promise<WorkItemEntity> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .update(workItems)
      .set({
        description: workItem.description,
        descriptionVersion: sql`case when ${workItems.description} is distinct from ${workItem.description} then ${workItems.descriptionVersion} + 1 else ${workItems.descriptionVersion} end`,
        updatedAt: workItem.updatedAt ?? new Date(),
      })
      .where(
        and(
          eq(workItems.id, workItem.id),
          eq(workItems.descriptionVersion, expectedVersion),
        ),
      )
      .returning();

    if (!row) {
      throw new WorkItemDescriptionConflict(workItem.id, expectedVersion);
    }

    return this.toEntity(row);
  }

  private async upsertMany(
    workItemEntities: WorkItemEntity[],
    writer: "sync" | "scarn",
    dbExecutor?: DbExecutor,
    setWhere?: SQL,
  ): Promise<WorkItemEntity[]> {
    if (workItemEntities.length === 0) {
      return [];
    }

    const db = dbExecutor ?? getDb();
    const rows = await db
      .insert(workItems)
      .values(workItemEntities.map((workItem) => toWorkItemRow(workItem)))
      .onConflictDoUpdate({
        target: [
          workItems.projectId,
          workItems.platform,
          workItems.platformKey,
        ],
        set: workItemUpsertSet(writer),
        ...(setWhere ? { setWhere } : {}),
      })
      .returning();

    return rows.map((row) => this.toEntity(row));
  }

  async saveManyIfSourceNewer(
    items: WorkItemEntity[],
    dbExecutor?: DbExecutor,
  ): Promise<WorkItemEntity[]> {
    return await this.upsertMany(items, "sync", dbExecutor, sourceNewerGuard);
  }

  async saveManyIfSourceNewerReturningSummaries(
    items: WorkItemEntity[],
    dbExecutor?: DbExecutor,
  ): Promise<SavedWorkItemSummary[]> {
    return await upsertWorkItemsIfSourceNewerReturningSummaries(
      dbExecutor ?? getDb(),
      items,
    );
  }

  async setStateMany(
    workItemEntities: WorkItemEntity[],
    dbExecutor?: DbExecutor,
  ): Promise<WorkItemEntity[]> {
    const rows = await setWorkItemStates(
      dbExecutor ?? getDb(),
      workItemEntities,
    );
    return rows.map((row) => this.toEntity(row));
  }

  async delete(id: WorkItemId, dbExecutor?: DbExecutor): Promise<number> {
    return await this.deleteMany([id], dbExecutor);
  }

  async deleteMany(
    ids: WorkItemId[],
    dbExecutor?: DbExecutor,
  ): Promise<number> {
    if (ids.length === 0) {
      return 0;
    }

    const db = dbExecutor ?? getDb();
    const rows = await db
      .delete(workItems)
      .where(inArray(workItems.id, ids))
      .returning({ id: workItems.id });

    return rows.length;
  }

  async deleteByProjectId(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<number> {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .delete(workItems)
      .where(eq(workItems.projectId, projectId))
      .returning({ id: workItems.id });

    return rows.length;
  }
}
