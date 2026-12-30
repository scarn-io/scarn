import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { WorkItemId } from "../contracts/work-item-id";
import type { WorkItemPlatform } from "../contracts/work-item-platform";
import type { WorkItemState } from "../contracts/work-item-state";

/**
 * What a sync upsert needs from a stored item: its identity, the state a
 * source close or reopen is compared with, the labels `labelsAdded` is diffed
 * against, the parent the upsert carries forward, and the `sourceUpdatedAt`
 * the newer-only guard compares with. No description or fields.
 */
export type WorkItemSourceState = {
  id: WorkItemId;
  projectId: UuidV7;
  platform: WorkItemPlatform;
  platformKey: string;
  state: WorkItemState;
  labels: readonly string[];
  parentWorkItemId: WorkItemId | null;
  sourceUpdatedAt: Date | null;
};

/** A row a lean sync upsert wrote, as `RETURNING` reports it. */
export type SavedWorkItemSummary = {
  id: WorkItemId;
  projectId: UuidV7;
  platform: WorkItemPlatform;
  platformKey: string;
  state: WorkItemState;
  labels: readonly string[];
};
