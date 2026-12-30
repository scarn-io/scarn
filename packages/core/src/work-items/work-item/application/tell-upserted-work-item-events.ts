import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { WorkItemPlatform } from "../contracts/work-item-platform";
import { sourceIdentityKeyOf } from "./upsert-work-item-candidates";
import type { WorkItemEventsPort } from "./work-item-events-port";

type PersistedWorkItem = {
  id: string;
  projectId: UuidV7;
  platform: WorkItemPlatform;
  platformKey: string;
  labels: readonly string[];
};

/**
 * Tells `workItemEvents` about the rows the upsert created (and that they
 * may be ready), then the labels each persisted item gained against its
 * stored row (every label, for a new one). Sync replaces the whole label
 * list, so this diff is where `labelsAdded` comes from.
 */
export const tellUpsertedWorkItemEvents = async (
  persisted: readonly PersistedWorkItem[],
  existingBySourceIdentity: ReadonlyMap<string, { labels: readonly string[] }>,
  workItemEvents: WorkItemEventsPort,
  tx: DbExecutor,
): Promise<void> => {
  const createdIds = persisted
    .filter(
      (workItem) =>
        !existingBySourceIdentity.has(sourceIdentityKeyOf(workItem)),
    )
    .map((workItem) => parseUuidV7(workItem.id));
  if (createdIds.length > 0) {
    await workItemEvents.created(createdIds, tx);
  }
  for (const workItem of persisted) {
    const previousLabels = new Set(
      existingBySourceIdentity.get(sourceIdentityKeyOf(workItem))?.labels ?? [],
    );
    const addedLabels = workItem.labels.filter(
      (label) => !previousLabels.has(label),
    );
    if (addedLabels.length > 0) {
      await workItemEvents.labelsAdded(
        parseUuidV7(workItem.id),
        addedLabels,
        tx,
      );
    }
  }
  if (createdIds.length > 0) {
    await workItemEvents.mayHaveBecomeReady(createdIds, tx);
  }
};
