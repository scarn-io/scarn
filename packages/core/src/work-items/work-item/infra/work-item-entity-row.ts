import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { workItems } from "@scarn/core/lib/db/schema";
import type { Logger } from "@scarn/observability/logging";
import { readStoredWorkItemFields } from "../contracts/work-item-fields-stored";
import {
  WorkItemEntity,
  type WorkItemEntityProps,
} from "../domain/work-item-entity";
import type { WorkItemFields } from "../contracts/work-item-field-value";
import { parseWorkItemId } from "../contracts/work-item-id";

type WorkItemRow = typeof workItems.$inferSelect;

/**
 * A work item's `fields`. They mirror the source system's form, so an
 * unreadable value is logged and read as no fields rather than failing the
 * read; the next sync writes them again.
 */
const fieldsFromRow = (row: WorkItemRow, logger: Logger): WorkItemFields => {
  const read = readStoredWorkItemFields(row.fields);
  if (!read.success) {
    logger.error(
      {
        table: "work_items",
        projectId: row.projectId,
        workItemId: row.id,
        reason: read.reason,
      },
      "Stored fields are unreadable; reading the work item without them",
    );
    return {};
  }
  return read.value;
};

/** A whole `work_items` row as the entity. */
export const workItemRowToEntity = (
  row: WorkItemRow,
  logger: Logger,
): WorkItemEntity =>
  WorkItemEntity.rehydrate({
    id: parseWorkItemId(row.id),
    projectId: row.projectId as UuidV7,
    platform: row.platform,
    platformId: row.platformId,
    platformKey: row.platformKey,
    url: row.url,
    title: row.title,
    description: row.description,
    descriptionVersion: row.descriptionVersion,
    sourceCreatedAt: row.sourceCreatedAt,
    sourceUpdatedAt: row.sourceUpdatedAt,
    fields: fieldsFromRow(row, logger),
    labels: row.labels,
    createdByUserId: row.createdByUserId as UuidV7 | null,
    assigneeUserId: row.assigneeUserId as UuidV7 | null,
    parentWorkItemId: row.parentWorkItemId
      ? parseWorkItemId(row.parentWorkItemId)
      : null,
    state: row.state,
    closure:
      row.closeReason && row.closedAt
        ? {
            reason: row.closeReason,
            resolution: row.resolution,
            closedAt: row.closedAt,
            closedByUserId: row.closedByUserId as UuidV7 | null,
            closedByTaskId: row.closedByTaskId as UuidV7 | null,
          }
        : null,
    spawnedByTaskId: row.spawnedByTaskId as UuidV7 | null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  } satisfies WorkItemEntityProps);
