import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { StartReadyWorkDeps } from "@scarn/core/tasks/task/application/start-ready-work";
import type { WorkItemEventsPort } from "@scarn/core/work-items/work-item/application/work-item-events-port";
import type { WorkItemRepo } from "@scarn/core/work-items/work-item/application/work-item-repo";
import type { WorkItemEntity } from "@scarn/core/work-items/work-item/domain/work-item-entity";
import type { AutomationEntity } from "../domain/automation-entity";
import type { AutomationDispatchDeps } from "./automation-dispatch";
import { AutomationEventBatch } from "./automation-event-batch";

export type AutomationRunnerDeps = StartReadyWorkDeps &
  AutomationDispatchDeps & {
    workItemRepo: Pick<WorkItemRepo, "loadMany">;
  };

/** Fires `self.attached` for a new attachment (see `attachWorkItemAutomation`). */
export type SelfAttachedPort = {
  selfAttached(
    workItem: WorkItemEntity,
    automation: AutomationEntity,
    tx: DbExecutor,
  ): Promise<void>;
};

/**
 * Listens to work item events (behind `WorkItemEventsPort`) and runs the
 * automations they match, in the transaction of the change that raised them.
 *
 * - An event on a child work item (`child.*`) runs the automations attached
 *   to its parent, unless the parent is closed.
 * - An event on a top-level work item (`workItem.*`) runs the project's
 *   enabled project automations, in key order.
 * - `self.attached` runs only the automation just attached.
 *
 * Readiness first queues the next run of every `waiting_for_work` Task on a
 * now-ready item (`startReadyWork`), then fires `ready` for the items that
 * are open with no open blockers. See `runAutomation` for rules, routes,
 * failure isolation and the activity lines.
 *
 * Each call is its own `AutomationEventBatch`; `batch` hands one out for a
 * caller delivering many events at once.
 */
export class AutomationRunner implements WorkItemEventsPort, SelfAttachedPort {
  constructor(private readonly deps: AutomationRunnerDeps) {}

  batch(): AutomationEventBatch {
    return new AutomationEventBatch(this.deps);
  }

  async created(workItemIds: UuidV7[], tx: DbExecutor): Promise<void> {
    await this.batch().created(workItemIds, tx);
  }

  async mayHaveBecomeReady(
    workItemIds: UuidV7[],
    tx: DbExecutor,
  ): Promise<void> {
    await this.batch().mayHaveBecomeReady(workItemIds, tx);
  }

  async closed(workItemIds: UuidV7[], tx: DbExecutor): Promise<void> {
    await this.batch().closed(workItemIds, tx);
  }

  async labelsAdded(
    workItemId: UuidV7,
    labels: string[],
    tx: DbExecutor,
  ): Promise<void> {
    await this.batch().labelsAdded([{ workItemId, labels }], tx);
  }

  async selfAttached(
    workItem: WorkItemEntity,
    automation: AutomationEntity,
    tx: DbExecutor,
  ): Promise<void> {
    await this.batch().selfAttached(workItem, automation, 0, tx);
  }
}
