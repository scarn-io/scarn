import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  readEventRuleAdmissionLimit,
  readEventRuleOccupancy,
  tryLockEventRuleAdmission,
} from "@scarn/core/pipeline-executions/pipeline-run/infra/event-rule-admission-queries";
import type { TaskEntity } from "../domain/task-entity";
import { limitedInLockOrder } from "./concurrency-group-lock-order";
import type {
  Arrival,
  ConcurrencyGroupFullError,
  ConcurrencyGroupHolder,
  TaskGroupDeps,
} from "./task-group";
import { scopedToTask } from "./task-group-scope";
import {
  concurrencyGroupKeyOf,
  type ConcurrencyGroupKey,
  type TaskMembership,
} from "./task-repo";

export type TaskGroupArrivalOptions = {
  leaving?: readonly UuidV7[];
  reservationId?: UuidV7;
  forceWait?: boolean;
};

const isSlotWaiting = (task: TaskEntity) =>
  task.status === "waiting_for_concurrency_slot";

const holderOf = (task: TaskEntity): ConcurrencyGroupHolder => ({
  taskId: task.id,
  name: task.name,
  state: isSlotWaiting(task) ? "waiting" : "running",
  href: `runs/tasks/${task.id}`,
});

/** Shared admission accounting; the error constructor keeps this module independent of the facade. */
export class TaskGroupAdmission {
  constructor(
    private readonly deps: TaskGroupDeps,
    private readonly FullError: typeof ConcurrencyGroupFullError,
  ) {}

  async reacquire(task: TaskEntity, tx: DbExecutor): Promise<void> {
    const groups = limitedInLockOrder(
      await this.deps.taskRepo.listMemberships(task.id, tx),
    );
    if (groups.length === 0) return;
    await this.lock(groups, tx);
    for (const group of groups) {
      const live = await this.deps.taskRepo.listLiveInConcurrencyGroup(
        group,
        tx,
      );
      const holding = live.filter(
        (each) => each.id !== task.id && !isSlotWaiting(each),
      );
      const reserved = await this.reservations(group, tx);
      const event = await this.eventOccupancy(group, tx, {
        taskIds: [task.id],
      });
      if (
        (event?.occupancy.holding ?? holding.length + reserved.holding) >=
        (event?.limit.max ?? group.max ?? Infinity)
      ) {
        throw new this.FullError(
          scopedToTask(group, task),
          holding.map((each) => each.id),
        );
      }
    }
  }

  async arrive(
    memberships: readonly TaskMembership[],
    tx: DbExecutor,
    { leaving = [], reservationId, forceWait = false }: TaskGroupArrivalOptions,
  ): Promise<Arrival> {
    const groups = limitedInLockOrder(memberships.map(concurrencyGroupKeyOf));
    await this.lock(groups, tx);
    const gone = new Set<string>(leaving);
    let arrival: Arrival = { decision: forceWait ? "wait" : "admit" };
    let eventWaitingBudget:
      | { group: ConcurrencyGroupKey; waiting: number; limit: number }
      | undefined;
    for (const group of groups) {
      const live = (
        await this.deps.taskRepo.listLiveInConcurrencyGroup(group, tx)
      ).filter((task) => !gone.has(task.id));
      const holding = live.filter((task) => !isSlotWaiting(task));
      const reserved = await this.reservations(group, tx, reservationId);
      const event = await this.eventOccupancy(group, tx, {
        taskIds: leaving,
        ...(reservationId ? { reservationId } : {}),
      });
      if (event) {
        eventWaitingBudget = {
          group,
          waiting: event.occupancy.waiting,
          limit: event.limit.waiting,
        };
      }
      if (
        !forceWait &&
        (event?.occupancy.holding ?? holding.length + reserved.holding) <
          (event?.limit.max ?? group.max ?? Infinity)
      )
        continue;
      if (
        (event?.occupancy.waiting ??
          live.length - holding.length + reserved.waiting) >=
        (event?.limit.waiting ?? group.waiting ?? 0)
      ) {
        return {
          decision: "drop",
          group,
          heldBy: holding.map((task) => task.id),
          holders: live.map(holderOf),
        };
      }
      arrival = { decision: "wait" };
    }
    if (
      arrival.decision === "wait" &&
      eventWaitingBudget &&
      eventWaitingBudget.waiting >= eventWaitingBudget.limit
    ) {
      return {
        decision: "drop",
        group: eventWaitingBudget.group,
        heldBy: [],
        holders: [],
      };
    }
    return arrival;
  }

  private async lock(groups: readonly ConcurrencyGroupKey[], tx: DbExecutor) {
    for (const group of groups) {
      if (group.kind !== "event_rule") continue;
      const owner = {
        projectId: group.projectId,
        eventRuleId: parseUuidV7(group.name),
        scope: group.scope,
      };
      if (!(await tryLockEventRuleAdmission(owner, tx))) {
        throw new this.FullError(group, []);
      }
    }
    await this.deps.taskRepo.lockConcurrencyGroups(groups, tx);
  }

  private async eventOccupancy(
    group: ConcurrencyGroupKey,
    tx: DbExecutor,
    excluding: Parameters<typeof readEventRuleOccupancy>[2],
  ) {
    if (group.kind !== "event_rule") return null;
    const owner = {
      projectId: group.projectId,
      eventRuleId: parseUuidV7(group.name),
      scope: group.scope,
    };
    const limit = await readEventRuleAdmissionLimit(owner, tx);
    return limit
      ? { limit, occupancy: await readEventRuleOccupancy(owner, tx, excluding) }
      : null;
  }

  private async reservations(
    group: ConcurrencyGroupKey,
    tx: DbExecutor,
    excluding?: UuidV7,
  ): Promise<{ holding: number; waiting: number }> {
    return (
      (await this.deps.standaloneConversationTurnRepo?.countReservations(
        group,
        tx,
        excluding,
      )) ?? { holding: 0, waiting: 0 }
    );
  }
}
