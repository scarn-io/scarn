import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";

/**
 * Told what happened to work items, in the transaction that made the change.
 * Work items own the port and never import what's behind it; `di.ts`
 * connects it to the automation aggregate's `AutomationRunner`.
 *
 * - `created`: items just inserted (a person's create, a sync's new rows, a
 *   child an agent creates).
 * - `mayHaveBecomeReady`: items whose readiness (open, no open blockers) may
 *   have changed: created and reopened items, the items a close or reopen
 *   was blocking, and the blocked item of a block added or removed. The
 *   listener checks readiness itself.
 * - `closed`: items that became closed.
 * - `labelsAdded`: the labels an item gained in one write (sync or Scarn).
 *
 * A listener may also offer `batch`, for a caller that delivers many events
 * at once (`DeferredWorkItemEvents`).
 */
export type WorkItemEventsPort = {
  created(workItemIds: UuidV7[], tx: DbExecutor): Promise<void>;
  mayHaveBecomeReady(workItemIds: UuidV7[], tx: DbExecutor): Promise<void>;
  closed(workItemIds: UuidV7[], tx: DbExecutor): Promise<void>;
  labelsAdded(
    workItemId: UuidV7,
    labels: string[],
    tx: DbExecutor,
  ): Promise<void>;
  batch?(): WorkItemEventsBatch;
};

/** The labels an item gained in one write. */
export type WorkItemLabelWrite = { workItemId: UuidV7; labels: string[] };

/**
 * The same events as `WorkItemEventsPort`, delivered by one caller in one
 * transaction, with every label write at once (handled in the order given).
 * The listener may read what the events are about once for the whole batch,
 * so use a batch for one delivery only.
 */
export type WorkItemEventsBatch = {
  created(workItemIds: UuidV7[], tx: DbExecutor): Promise<void>;
  mayHaveBecomeReady(workItemIds: UuidV7[], tx: DbExecutor): Promise<void>;
  closed(workItemIds: UuidV7[], tx: DbExecutor): Promise<void>;
  labelsAdded(writes: WorkItemLabelWrite[], tx: DbExecutor): Promise<void>;
};
