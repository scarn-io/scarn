import { and, eq, getColumns, ne, or, sql } from "drizzle-orm";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { workItems } from "@scarn/core/lib/db/schema";
import type {
  SavedWorkItemSummary,
  WorkItemSourceState,
} from "../application/work-item-source-state";
import type { WorkItemEntity } from "../domain/work-item-entity";
import { parseWorkItemId } from "../contracts/work-item-id";
import type { WorkItemPlatform } from "../contracts/work-item-platform";
import {
  sourceNewerGuard,
  toClosureColumns,
  toWorkItemRow,
  workItemUpsertSet,
} from "./work-item-row";

/**
 * The lean reads and writes behind a sync upsert that only needs ids, states
 * and labels back (the task-run import), and the batched state write every
 * close and reopen goes through. Kept apart from `DrizzleWorkItemRepo`, which
 * delegates here.
 */

type PlatformIdentity = {
  projectId: UuidV7;
  platform: WorkItemPlatform;
  sourceIdentity: string;
};

const summaryColumns = {
  id: workItems.id,
  projectId: workItems.projectId,
  platform: workItems.platform,
  platformKey: workItems.platformKey,
  state: workItems.state,
  labels: workItems.labels,
};

export const loadWorkItemSourceStates = async (
  db: DbExecutor,
  identities: PlatformIdentity[],
): Promise<WorkItemSourceState[]> => {
  if (identities.length === 0) {
    return [];
  }
  const rows = await db
    .select({
      ...summaryColumns,
      parentWorkItemId: workItems.parentWorkItemId,
      sourceUpdatedAt: workItems.sourceUpdatedAt,
    })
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

  return rows.map((row) => ({
    id: parseWorkItemId(row.id),
    projectId: row.projectId as UuidV7,
    platform: row.platform,
    platformKey: row.platformKey,
    state: row.state,
    labels: row.labels,
    parentWorkItemId: row.parentWorkItemId
      ? parseWorkItemId(row.parentWorkItemId)
      : null,
    sourceUpdatedAt: row.sourceUpdatedAt,
  }));
};

export const upsertWorkItemsIfSourceNewerReturningSummaries = async (
  db: DbExecutor,
  items: WorkItemEntity[],
): Promise<SavedWorkItemSummary[]> => {
  if (items.length === 0) {
    return [];
  }
  const rows = await db
    .insert(workItems)
    .values(items.map((workItem) => toWorkItemRow(workItem)))
    .onConflictDoUpdate({
      target: [workItems.projectId, workItems.platform, workItems.platformKey],
      set: workItemUpsertSet("sync"),
      setWhere: sourceNewerGuard,
    })
    .returning(summaryColumns);

  return rows.map((row) => ({
    id: parseWorkItemId(row.id),
    projectId: row.projectId as UuidV7,
    platform: row.platform,
    platformKey: row.platformKey,
    state: row.state,
    labels: row.labels,
  }));
};

const isoOrNull = (date: Date | null | undefined) =>
  date ? date.toISOString() : null;

/**
 * One `UPDATE … FROM (VALUES …)` writing each item's state and closure where
 * its stored state differs. Returns the changed rows in input order.
 */
export const setWorkItemStates = async (
  db: DbExecutor,
  items: WorkItemEntity[],
): Promise<(typeof workItems.$inferSelect)[]> => {
  if (items.length === 0) {
    return [];
  }
  const values = sql.join(
    items.map((workItem) => {
      const closure = toClosureColumns(workItem);
      return sql`(${workItem.id}::uuid, ${workItem.state}::public.work_item_state, ${closure.closeReason}::public.work_item_close_reason, ${closure.resolution}::text, ${isoOrNull(closure.closedAt)}::timestamptz, ${closure.closedByUserId}::uuid, ${closure.closedByTaskId}::uuid, ${isoOrNull(workItem.updatedAt) ?? new Date().toISOString()}::timestamptz)`;
    }),
    sql`, `,
  );
  const rows = await db
    .update(workItems)
    .set({
      state: sql`v.state`,
      closeReason: sql`v.close_reason`,
      resolution: sql`v.resolution`,
      closedAt: sql`v.closed_at`,
      closedByUserId: sql`v.closed_by_user_id`,
      closedByTaskId: sql`v.closed_by_task_id`,
      updatedAt: sql`v.updated_at`,
    })
    .from(
      sql`(values ${values}) as v(id, state, close_reason, resolution, closed_at, closed_by_user_id, closed_by_task_id, updated_at)`,
    )
    .where(and(eq(workItems.id, sql`v.id`), ne(workItems.state, sql`v.state`)))
    .returning(getColumns(workItems));

  const order = new Map<string, number>(
    items.map((workItem, index) => [workItem.id, index]),
  );
  return rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
};
