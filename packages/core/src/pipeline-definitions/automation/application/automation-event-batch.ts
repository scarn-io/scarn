import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { startReadyWork } from "@scarn/core/tasks/task/application/start-ready-work";
import type {
  WorkItemEventsBatch,
  WorkItemLabelWrite,
} from "@scarn/core/work-items/work-item/application/work-item-events-port";
import type { WorkItemEntity } from "@scarn/core/work-items/work-item/domain/work-item-entity";
import {
  parseWorkItemId,
  type WorkItemId,
} from "@scarn/core/work-items/work-item/contracts/work-item-id";
import { noopLogger } from "@scarn/observability/logging";
import type { AutomationEntity } from "../domain/automation-entity";
import type { AutomationVersionEntity } from "../domain/automation-version-entity";
import { MAX_AUTOMATION_DEPTH, runAutomation } from "./automation-dispatch";
import type { WorkItemEventContext } from "./automation-event-context";
import type { ResolvedAutomation } from "./automation-repo";
import type { AutomationRunnerDeps } from "./automation-runner";

/**
 * One delivery of work item events to `AutomationRunner` (see there for the
 * rules). It reads each work item, parent, project's enabled automations
 * and automation's latest version at most once, and reuses them for every
 * event it is given. That is sound because what automations do (start
 * Tasks and pipeline runs, attach automations, write activity) never
 * changes those rows; attachments, which `attach` does write, are read
 * fresh each time. Use one batch per delivery, in one transaction.
 */
export class AutomationEventBatch implements WorkItemEventsBatch {
  private readonly workItems = new Map<WorkItemId, WorkItemEntity | null>();
  private readonly projectAutomations = new Map<
    UuidV7,
    Promise<ResolvedAutomation[]>
  >();
  private readonly latestVersions = new Map<
    UuidV7,
    Promise<AutomationVersionEntity | null>
  >();

  constructor(private readonly deps: AutomationRunnerDeps) {}

  async created(workItemIds: UuidV7[], tx: DbExecutor): Promise<void> {
    for (const workItem of await this.load(workItemIds, tx)) {
      await this.fireAbout(workItem, "created", null, tx);
    }
  }

  async mayHaveBecomeReady(
    workItemIds: UuidV7[],
    tx: DbExecutor,
  ): Promise<void> {
    await startReadyWork(workItemIds, this.deps, tx);
    const open = (await this.load(workItemIds, tx)).filter(
      (workItem) => workItem.state === "open",
    );
    if (open.length === 0) {
      return;
    }
    const blocked = new Set<string>(
      await this.deps.workItemBlockRepo.listIdsWithOpenBlockers(
        open.map((workItem) => parseUuidV7(workItem.id)),
        tx,
      ),
    );
    for (const workItem of open) {
      if (!blocked.has(workItem.id)) {
        await this.fireAbout(workItem, "ready", null, tx);
      }
    }
  }

  async closed(workItemIds: UuidV7[], tx: DbExecutor): Promise<void> {
    for (const workItem of await this.load(workItemIds, tx)) {
      if (workItem.parentWorkItemId !== null) {
        await this.fireAbout(workItem, "closed", null, tx);
      }
    }
  }

  async labelsAdded(
    writes: WorkItemLabelWrite[],
    tx: DbExecutor,
  ): Promise<void> {
    await this.load(
      writes.map((write) => write.workItemId),
      tx,
    );
    for (const write of writes) {
      const [workItem] = await this.load([write.workItemId], tx);
      if (!workItem || workItem.parentWorkItemId !== null) {
        continue;
      }
      for (const label of write.labels) {
        await this.fireAbout(workItem, "label.added", label, tx);
      }
    }
  }

  async selfAttached(
    workItem: WorkItemEntity,
    automation: AutomationEntity,
    depth: number,
    tx: DbExecutor,
  ): Promise<void> {
    if (depth >= MAX_AUTOMATION_DEPTH) {
      (this.deps.logger ?? noopLogger).warn(
        { automation: automation.key, workItemId: workItem.id, depth },
        "Automation depth limit reached; self.attached not fired",
      );
      return;
    }
    const latestVersion = await this.latestVersionOf(automation.id, tx);
    await this.run(
      [{ automation, latestVersion }],
      { event: "self.attached", workItem, child: null, label: null },
      depth,
      tx,
    );
  }

  /**
   * Fires the event about `workItem`: `child.<kind>` to its parent's
   * attachments when it has a parent, else `workItem.<kind>` to the
   * project automations. `child.closed` has no project counterpart.
   */
  private async fireAbout(
    workItem: WorkItemEntity,
    kind: "created" | "ready" | "closed" | "label.added",
    label: string | null,
    tx: DbExecutor,
  ): Promise<void> {
    if (workItem.parentWorkItemId === null) {
      if (kind === "closed") {
        return;
      }
      await this.run(
        await this.enabledProjectAutomations(workItem.projectId, tx),
        { event: `workItem.${kind}`, workItem, child: null, label },
        0,
        tx,
      );
      return;
    }
    if (kind === "label.added") {
      return;
    }
    const [parent] = await this.load([workItem.parentWorkItemId], tx);
    if (!parent || parent.state === "closed") {
      return;
    }
    const attachments = await this.deps.workItemAutomationRepo.listByWorkItemId(
      parent.id,
      tx,
    );
    await this.run(
      attachments,
      {
        event: `child.${kind}`,
        workItem: parent,
        child: workItem,
        label: null,
      },
      0,
      tx,
    );
  }

  private async run(
    automations: ResolvedAutomation[],
    context: WorkItemEventContext,
    depth: number,
    tx: DbExecutor,
  ): Promise<void> {
    for (const automation of automations) {
      await runAutomation(
        automation,
        context,
        depth,
        async (attached, nextDepth, attachTx) => {
          await this.selfAttached(
            attached.workItem,
            attached.automation,
            nextDepth,
            attachTx,
          );
        },
        this.deps,
        tx,
      );
    }
  }

  private enabledProjectAutomations(
    projectId: UuidV7,
    tx: DbExecutor,
  ): Promise<ResolvedAutomation[]> {
    let automations = this.projectAutomations.get(projectId);
    if (!automations) {
      automations = this.deps.automationRepo.listEnabledProjectAutomations(
        projectId,
        tx,
      );
      this.projectAutomations.set(projectId, automations);
    }
    return automations;
  }

  private latestVersionOf(
    automationId: UuidV7,
    tx: DbExecutor,
  ): Promise<AutomationVersionEntity | null> {
    let latest = this.latestVersions.get(automationId);
    if (!latest) {
      latest = this.deps.automationRepo.loadLatestActiveVersion(automationId, tx);
      this.latestVersions.set(automationId, latest);
    }
    return latest;
  }

  /** The work items that exist, in `workItemIds` order; reads only those not read yet, in one query. */
  private async load(
    workItemIds: readonly string[],
    tx: DbExecutor,
  ): Promise<WorkItemEntity[]> {
    const ids = workItemIds.map(parseWorkItemId);
    const missing = [...new Set(ids)].filter((id) => !this.workItems.has(id));
    if (missing.length > 0) {
      const loaded = await this.deps.workItemRepo.loadMany(missing, tx);
      for (const id of missing) {
        this.workItems.set(id, null);
      }
      for (const workItem of loaded) {
        this.workItems.set(workItem.id, workItem);
      }
    }
    return ids.flatMap((id) => {
      const workItem = this.workItems.get(id);
      return workItem ? [workItem] : [];
    });
  }
}
