/**
 * Promotion: a Task ended, so its group instances may have room. Waiting
 * Tasks there are admitted, oldest first, when every group they're in has
 * room (plan decision 8).
 *
 * The waiting Tasks and their memberships are read first without locks
 * (memberships never change), then the union of their limited groups and
 * the ended Task's is locked in sorted order, and the waiting Tasks are read
 * again under the locks. A Task that started waiting between the two reads
 * may be in a group outside that union: its lock is only tried
 * (`tryLockConcurrencyGroup`), never waited for, so locks are never taken out
 * of order; when another transaction holds it, the Task stays waiting for
 * that group's next promotion.
 */
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TaskEntity } from "../domain/task-entity";
import {
  concurrencyGroupLockKey,
  limitedInLockOrder,
} from "./concurrency-group-lock-order";
import type { TaskGroupDeps } from "./task-group";
import type { ConcurrencyGroupKey } from "./task-repo";
import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import {
  readEventRuleAdmissionLimit,
  readEventRuleOccupancy,
} from "@scarn/core/pipeline-executions/pipeline-run/infra/event-rule-admission-queries";

const isSlotWaiting = (task: TaskEntity): boolean =>
  task.status === "waiting_for_concurrency_slot";

/** Free places per limited group instance, read once each under its lock. */
class FreePlaces {
  private readonly free = new Map<string, number>();

  constructor(
    private readonly deps: TaskGroupDeps,
    private readonly locked: Set<string>,
    private readonly tx: DbExecutor,
  ) {}

  /** Takes the instance's lock if it isn't held yet; false when another transaction holds it. */
  async lock(group: ConcurrencyGroupKey): Promise<boolean> {
    const key = concurrencyGroupLockKey(group);
    if (this.locked.has(key)) {
      return true;
    }
    if (!(await this.deps.taskRepo.tryLockConcurrencyGroup(group, this.tx))) {
      return false;
    }
    this.locked.add(key);
    return true;
  }

  async of(group: ConcurrencyGroupKey & { max: number }): Promise<number> {
    const key = concurrencyGroupLockKey(group);
    const known = this.free.get(key);
    if (known !== undefined) {
      return known;
    }
    if (group.kind === "event_rule") {
      const owner = {
        projectId: group.projectId,
        eventRuleId: parseUuidV7(group.name),
        scope: group.scope,
      };
      const limit = await readEventRuleAdmissionLimit(owner, this.tx);
      const occupancy = await readEventRuleOccupancy(owner, this.tx);
      const free = Math.max(0, (limit?.max ?? group.max) - occupancy.holding);
      this.free.set(key, free);
      return free;
    }
    const live = await this.deps.taskRepo.listLiveInConcurrencyGroup(
      group,
      this.tx,
    );
    const holding = live.filter((each) => !isSlotWaiting(each)).length;
    const reserved =
      await this.deps.standaloneConversationTurnRepo?.countReservations(
        group,
        this.tx,
      );
    const free = Math.max(0, group.max - holding - (reserved?.holding ?? 0));
    this.free.set(key, free);
    return free;
  }

  take(group: ConcurrencyGroupKey): void {
    const key = concurrencyGroupLockKey(group);
    this.free.set(key, (this.free.get(key) ?? 0) - 1);
  }
}

const hasLimit = (
  group: ConcurrencyGroupKey,
): group is ConcurrencyGroupKey & { max: number } => group.max !== null;

/**
 * The waiting Tasks in `ended`'s group instances that now have room in all
 * their groups, oldest first, locked for update; the caller admits them in
 * the same transaction.
 */
export const takePromotable = async (
  ended: TaskEntity,
  deps: TaskGroupDeps,
  tx: DbExecutor,
): Promise<TaskEntity[]> => {
  const own = await deps.taskRepo.listMemberships(ended.id, tx);
  return await takePromotableInGroups(own, deps, tx);
};

export const takePromotableInGroups = async (
  own: readonly ConcurrencyGroupKey[],
  deps: TaskGroupDeps,
  tx: DbExecutor,
): Promise<TaskEntity[]> => {
  if (own.length === 0) {
    return [];
  }
  const seen = await deps.taskRepo.listWaitingMemberships(own, tx);
  for (const [taskId, groups] of seen) {
    if (groups.some((group) => group.kind === "event_rule")) {
      seen.delete(taskId);
    }
  }
  const ownLimited = limitedInLockOrder(
    own.filter((group) => group.kind !== "event_rule"),
  );
  if (seen.size === 0 && ownLimited.length === 0) {
    return [];
  }
  const toLock = limitedInLockOrder([
    ...ownLimited,
    ...[...seen.values()].flat(),
  ]);
  await deps.taskRepo.lockConcurrencyGroups(toLock, tx);
  const waiting = await deps.taskRepo.lockWaitingInConcurrencyGroups(own, tx);
  if (waiting.length === 0) {
    return [];
  }
  const places = new FreePlaces(
    deps,
    new Set(toLock.map(concurrencyGroupLockKey)),
    tx,
  );
  const promoted: TaskEntity[] = [];
  for (const each of waiting) {
    if (each.startedByEventRuleId && each.pipelineRunId === null) continue;
    const groups = (
      seen.get(each.id) ?? (await deps.taskRepo.listMemberships(each.id, tx))
    ).filter(hasLimit);
    if (await hasRoomInAll(groups, places)) {
      groups.forEach((group) => {
        places.take(group);
      });
      promoted.push(each);
    }
  }
  return promoted;
};

const hasRoomInAll = async (
  groups: readonly (ConcurrencyGroupKey & { max: number })[],
  places: FreePlaces,
): Promise<boolean> => {
  for (const group of groups) {
    if (!(await places.lock(group)) || (await places.of(group)) <= 0) {
      return false;
    }
  }
  return true;
};
