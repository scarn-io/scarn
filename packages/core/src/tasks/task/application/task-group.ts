/**
 * Concurrency groups. A step with `concurrency: { max, waiting }` lets at
 * most `max` of its Tasks hold a place on one work item, and up to `waiting`
 * more wait for one (`waiting_for_concurrency_slot`); a Task past both is
 * dropped and never created. The group is the step key on the work item, so
 * every version of the step, and every way its Tasks were started (`POST
 * /tasks`, default assignment, an automation, a pipeline visit), share it.
 * With `per: "project"` the group is the step key across the project, and
 * every Task of the step joins it, with a work item or without.
 *
 * Every Task of the group that hasn't ended holds a place, including one
 * waiting for a person or for its work item's blockers: it's still live and
 * will run again. Automatic retries and continuations keep that place;
 * a person's retry of an ended Task must reacquire it.
 * Steps without `concurrency`, and prompt Tasks (no step definition), skip
 * the group.
 *
 * A step version can also name up to two named groups
 * (`concurrencyGroups`), which every Task of that version joins when it has
 * a value for the group's `per`; groups of different steps that name the
 * same group are shared.
 *
 * A Task a schedule started also belongs to the schedule's group: every
 * Task the schedule started, limited by the schedule rule's `concurrency`,
 * and to the named groups the rule joins (`concurrencyGroups`).
 * It has no work item, so its step's per-work-item group doesn't apply to
 * it; a project-wide step group does.
 *
 * A chat joins the own group of the chat config source its concurrency
 * came from (`kind: "chat"`, named by the source, project-wide) and the
 * named group the config names (`chatConcurrencyDeclarer`).
 *
 * A Task can be in several groups; it's admitted only when every one has
 * room, and otherwise waits (holding a place in none) or is dropped.
 * Arrivals, retries and promotions take their groups' advisory locks
 * (`TaskRepo.lockConcurrencyGroups`), sorted by lock key, for the rest of
 * their transaction, so two of them in parallel take turns, see each other's
 * Tasks and never deadlock.
 */
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { CoreError } from "@scarn/core/lib/errors";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { ConcurrencyGroupRepo } from "@scarn/core/pipeline-definitions/concurrency-group/application/concurrency-group-repo";
import {
  ConcurrencyGroupEntity,
  type ConcurrencyGroupPer,
} from "@scarn/core/pipeline-definitions/concurrency-group/domain/concurrency-group-entity";
import {
  stepConcurrencyLimit,
  stepConcurrencyPer,
} from "@scarn/core/pipeline-definitions/step-definition/domain/step-concurrency";
import type { StepConcurrency } from "@scarn/core/pipeline-definitions/step-definition/domain/step-definition-entity";
import type { TaskRunRepo } from "@scarn/core/tasks/task-run/application/task-run-repo";
import type { WorkNotifier } from "@scarn/core/tasks/task-run/application/work-notifier";
import type { WorkItemBlockRepo } from "@scarn/core/work-items/work-item-block/application/work-item-block-repo";
import type { ChatConcurrencyDeclarer } from "@scarn/core/conversations/chat-config/domain/chat-concurrency";
import type { TaskEntity } from "../domain/task-entity";
import { limitedInLockOrder } from "./concurrency-group-lock-order";
import type { TaskPipelineRunPort } from "./task-pipeline-run-port";
import { followUpRunBase, holdsFloor } from "./follow-up";
import { takePromotable } from "./task-group-promotion";
import {
  scopedToTask,
  scopeText,
  type FullConcurrencyGroup,
} from "./task-group-scope";
import {
  concurrencyGroupKeyOf,
  type ConcurrencyGroupKey,
  type TaskMembership,
  type TaskRepo,
} from "./task-repo";

export const CONCURRENCY_GROUP_FULL = "Scarn.ConcurrencyGroupFull";

export { scopedToTask, type FullConcurrencyGroup } from "./task-group-scope";

/**
 * How an error or outcome names a full group: `scope` is the work item ID
 * the instance is keyed by, or null for a project-wide group.
 */
export type FullConcurrencyGroupRef = {
  kind: ConcurrencyGroupKey["kind"];
  name: string;
  scope: string | null;
};

export const fullConcurrencyGroupRef = (
  group: FullConcurrencyGroup,
): FullConcurrencyGroupRef => ({
  kind: group.kind,
  name: group.name,
  scope: group.scope === "" ? null : group.scope,
});

/**
 * A live Task in a full group instance, as the 409 names it (decision 18 of
 * `docs/plans/conversations-never-end.md`): its name (null for a prompt
 * Task), whether it holds a place or waits for one, and its page relative
 * to the project.
 */
export type ConcurrencyGroupHolder = {
  taskId: UuidV7;
  name: string | null;
  state: "running" | "waiting";
  href: string;
};

const isSlotWaiting = (task: TaskEntity): boolean =>
  task.status === "waiting_for_concurrency_slot";

const holderOf = (task: TaskEntity): ConcurrencyGroupHolder => ({
  taskId: task.id,
  name: task.name,
  state: isSlotWaiting(task) ? "waiting" : "running",
  href: `runs/tasks/${task.id}`,
});

/** Where a Task that arrives at its group goes. */
export type Arrival =
  | { decision: "admit" }
  | { decision: "wait" }
  /**
   * `heldBy` are the Tasks holding the full `group`'s places, oldest first;
   * `holders` every live Task in it, the waiting ones too.
   */
  | {
      decision: "drop";
      group: ConcurrencyGroupKey;
      heldBy: UuidV7[];
      holders: ConcurrencyGroupHolder[];
    };

const fullGroupText = (group: FullConcurrencyGroup) => {
  switch (group.kind) {
    case "step":
      return {
        message: `The concurrency group of step "${group.name}" ${scopeText(group)} is full`,
        meta: { stepKey: group.name },
      };
    case "schedule":
      return {
        message: `The concurrency group of schedule ${group.name} is full`,
        meta: { scheduleId: group.name },
      };
    case "named":
      return {
        message: `The concurrency group "${group.name}" is full`,
        meta: {},
      };
    case "chat":
      return {
        message: `The chat concurrency group of ${group.name} is full`,
        meta: {},
      };
  }
};

const holderText = (holder: ConcurrencyGroupHolder) =>
  `${holder.name ?? `Task ${holder.taskId}`} is ${holder.state}`;

const groupLabel = (group: FullConcurrencyGroup) =>
  group.scope === "" ? group.name : `${group.name} ${scopeText(group)}`;

/**
 * Decision 18's copy: who holds the group and what to do, e.g. "Grilling is
 * running and Plan is waiting in plan on this work item. Try again when one
 * of them ends."
 */
const holdersMessage = (
  group: FullConcurrencyGroup,
  holders: readonly ConcurrencyGroupHolder[],
) => {
  const named = holders.map(holderText);
  const who =
    named.length <= 2
      ? named.join(" and ")
      : `${named.slice(0, -1).join(", ")} and ${String(named.at(-1))}`;
  const which = holders.length === 1 ? "it" : "one of them";
  return `${who} in ${groupLabel(group)}. Try again when ${which} ends.`;
};

/**
 * A new Task was dropped because a concurrency group of it is full (409).
 * `meta.group` names the first full group in lock order and `meta.heldBy`
 * lists the Tasks holding its places, oldest first; `meta.stepKey` /
 * `meta.scheduleId` are also set when that group is a step's / schedule's.
 * With `holders`, `meta.holders` names every live Task in the group (name,
 * whether it runs or waits, and its page) and the message says who to wait
 * for.
 */
export class ConcurrencyGroupFullError extends CoreError {
  readonly group: FullConcurrencyGroup;
  readonly heldBy: UuidV7[];
  readonly holders: ConcurrencyGroupHolder[];

  constructor(
    group: FullConcurrencyGroup,
    heldBy: readonly UuidV7[],
    holders: readonly ConcurrencyGroupHolder[] = [],
  ) {
    const held = `it is held by Task${heldBy.length === 1 ? "" : "s"} ${heldBy.join(", ")}`;
    const { message, meta } = fullGroupText(group);
    super({
      code: CONCURRENCY_GROUP_FULL,
      message:
        holders.length > 0
          ? holdersMessage(group, holders)
          : `${message}; ${held}`,
      meta: {
        ...meta,
        group: fullConcurrencyGroupRef(group),
        heldBy: [...heldBy],
        ...(holders.length > 0 ? { holders: [...holders] } : {}),
      },
      status: 409,
    });
    this.group = { kind: group.kind, name: group.name, scope: group.scope };
    this.heldBy = [...heldBy];
    this.holders = [...holders];
  }
}

/**
 * What declares a new Task's groups: the step version it starts (its key,
 * limit and named groups), and the schedule that started it. Null when there
 * is none.
 */
export type TaskDeclarers = {
  /** For a follow-up, the Task it follows: the follow-up joins its group instances. */
  followed?: { taskId: UuidV7 } | undefined;
  step: {
    stepKey: string;
    concurrency: StepConcurrency | null;
    namedGroups: readonly string[];
  } | null;
  schedule: {
    scheduleId: UuidV7;
    concurrency: StepConcurrency | null;
    concurrencyGroupKeys: readonly string[];
  } | null;
  /** A starting chat's config source: its own group (`kind: "chat"`) and named group. */
  chat?: ChatConcurrencyDeclarer | null | undefined;
};

/** The values of a new Task that a group's `per` can be keyed by. */
export type TaskScopeValues = Pick<
  TaskEntity,
  "projectId" | "workItemId" | "pipelineRunId"
>;

/**
 * A `per: "workItem"` group is keyed by the Task's work item, or by its
 * pipeline run when it has none, so a step's default group still allows one
 * Task per run; a Task with neither skips it.
 */
const scopeOf = (
  per: ConcurrencyGroupPer,
  task: TaskScopeValues,
): string | null =>
  per === "project" ? "" : (task.workItemId ?? task.pipelineRunId);

export type TaskGroupDeps = {
  taskRepo: TaskRepo;
  concurrencyGroupRepo: Pick<
    ConcurrencyGroupRepo,
    "findOrCreate" | "findNamedForShare" | "loadMany"
  >;
  taskRunRepo: Pick<TaskRunRepo, "create" | "listOutlinesByTaskId">;
  workItemBlockRepo: Pick<WorkItemBlockRepo, "listIdsWithOpenBlockers">;
  taskPipelineRun: Pick<TaskPipelineRunPort, "findVisitBaseBranch">;
  timeProvider: TimeProvider;
  workNotifier: WorkNotifier;
};

export class TaskGroup {
  constructor(private readonly deps: TaskGroupDeps) {}

  /**
   * The groups a new Task joins: every group its declarers declare for
   * which the Task has a value of the stored group's `per`, each once.
   * A step declares its own group (`per` from its limit, per work item by
   * default) and its version's named groups; a schedule its own (`per:
   * "project"`) and its rule's named groups; a chat's config source its
   * own (`per: "project"`, with a limit) and its named group; a followed Task the group
   * instances it's in, since its follow-up runs the same config (ADR 0024,
   * decision 5). A missing group row is created with the declarer's `per`
   * and limit; an existing row's `per` wins over the declarer's. A named
   * group is never created here: publishing checked it exists, and one
   * deleted since still applies, since the version still declares it.
   */
  async groupsOf(
    task: TaskScopeValues,
    declarers: TaskDeclarers,
    tx: DbExecutor,
  ): Promise<TaskMembership[]> {
    const now = this.deps.timeProvider.now();
    const declared: ConcurrencyGroupEntity[] = [];
    if (declarers.step) {
      declared.push(
        ConcurrencyGroupEntity.create({
          projectId: task.projectId,
          kind: "step",
          name: declarers.step.stepKey,
          per: stepConcurrencyPer(declarers.step.concurrency),
          limit: stepConcurrencyLimit(declarers.step.concurrency),
          now,
        }),
      );
    }
    if (declarers.schedule) {
      declared.push(
        ConcurrencyGroupEntity.create({
          projectId: task.projectId,
          kind: "schedule",
          name: declarers.schedule.scheduleId,
          per: "project",
          limit: stepConcurrencyLimit(declarers.schedule.concurrency),
          now,
        }),
      );
    }
    if (declarers.chat?.limit) {
      declared.push(
        ConcurrencyGroupEntity.create({
          projectId: task.projectId,
          kind: "chat",
          name: declarers.chat.source,
          per: "project",
          limit: declarers.chat.limit,
          now,
        }),
      );
    }
    const groups = [];
    for (const candidate of declared) {
      groups.push(
        await this.deps.concurrencyGroupRepo.findOrCreate(candidate, tx),
      );
    }
    const namedGroups = [
      ...new Set([
        ...(declarers.step?.namedGroups ?? []),
        ...(declarers.schedule?.concurrencyGroupKeys ?? []),
        ...(declarers.chat?.namedGroup ? [declarers.chat.namedGroup] : []),
      ]),
    ];
    if (namedGroups.length > 0) {
      groups.push(
        ...(await this.deps.concurrencyGroupRepo.findNamedForShare(
          { projectId: task.projectId, names: namedGroups },
          tx,
        )),
      );
    }
    const memberships: TaskMembership[] = declarers.followed
      ? await this.membershipsOf(declarers.followed.taskId, tx)
      : [];
    for (const group of groups) {
      const scope = scopeOf(group.per, task);
      if (
        scope === null ||
        memberships.some((each) => each.group.id === group.id)
      ) {
        continue;
      }
      memberships.push({ group, scope });
    }
    return memberships;
  }

  /** The group instances `taskId` is in, as memberships a new Task can join. */
  private async membershipsOf(
    taskId: UuidV7,
    tx: DbExecutor,
  ): Promise<TaskMembership[]> {
    const keys = await this.deps.taskRepo.listMemberships(taskId, tx);
    const rows = await this.deps.concurrencyGroupRepo.loadMany(
      keys.map((key) => key.groupId),
      tx,
    );
    return keys.flatMap((key) => {
      const group = rows.find((row) => row.id === key.groupId);
      return group ? [{ group, scope: key.scope }] : [];
    });
  }

  /**
   * An ended Task reacquires a place in every group it's in, all or nothing,
   * never joining a waiting queue; throws `ConcurrencyGroupFullError` naming
   * the first full group in lock order.
   */
  async reacquire(task: TaskEntity, tx: DbExecutor): Promise<void> {
    const groups = limitedInLockOrder(
      await this.deps.taskRepo.listMemberships(task.id, tx),
    );
    if (groups.length === 0) {
      return;
    }
    await this.deps.taskRepo.lockConcurrencyGroups(groups, tx);
    for (const group of groups) {
      const live = await this.deps.taskRepo.listLiveInConcurrencyGroup(
        group,
        tx,
      );
      const holding = live.filter(
        (each) => each.id !== task.id && !isSlotWaiting(each),
      );
      if (holding.length >= (group.max ?? Infinity)) {
        throw new ConcurrencyGroupFullError(
          scopedToTask(group, task),
          holding.map((each) => each.id),
        );
      }
    }
  }

  /**
   * Decides, under its groups' locks (taken in lock order), whether a new
   * Task with these memberships (from `groupsOf`) is let in (`admit`: every
   * group has room), waits (`wait`: some group is full but has waiting room
   * left in every full one) or is dropped (`drop`: some full group has no
   * waiting room; it names the first in lock order), under the limits stored
   * on the group rows. A waiting Task holds a place in none of its groups.
   * The caller creates the Task and its memberships in the same transaction,
   * so the locks cover them. `leaving` are live Tasks the caller is about to
   * end in the same transaction: they're counted as gone.
   */
  async arrive(
    memberships: readonly TaskMembership[],
    tx: DbExecutor,
    { leaving = [] }: { leaving?: readonly UuidV7[] } = {},
  ): Promise<Arrival> {
    const groups = limitedInLockOrder(memberships.map(concurrencyGroupKeyOf));
    if (groups.length === 0) {
      return { decision: "admit" };
    }
    await this.deps.taskRepo.lockConcurrencyGroups(groups, tx);
    const gone = new Set<string>(leaving);
    let arrival: Arrival = { decision: "admit" };
    for (const group of groups) {
      const live = (
        await this.deps.taskRepo.listLiveInConcurrencyGroup(group, tx)
      ).filter((task) => !gone.has(task.id));
      const holding = live.filter((task) => !isSlotWaiting(task));
      if (holding.length < (group.max ?? Infinity)) {
        continue;
      }
      if (live.length - holding.length >= (group.waiting ?? 0)) {
        return {
          decision: "drop",
          group,
          heldBy: holding.map((task) => task.id),
          holders: live.map(holderOf),
        };
      }
      arrival = { decision: "wait" };
    }
    return arrival;
  }

  /**
   * `task` ended (or was cancelled while it waited): admits, oldest first,
   * the waiting Tasks in its groups that now have room in every group
   * they're in (`takePromotable`), under the limits stored on the group rows,
   * which a deleted group keeps; a group with no limit has room for all. A
   * pipeline visit's Task starts from its visit's base branch and, as on
   * arrival, doesn't wait for its work item's blockers; a Task with no work
   * item has none to wait for.
   */
  async ended(task: TaskEntity, tx: DbExecutor): Promise<void> {
    const promoted = await takePromotable(task, this.deps, tx);
    if (promoted.length === 0) {
      return;
    }
    const workItemIds = [
      ...new Set(
        promoted.flatMap((each) =>
          each.workItemId === null ? [] : [each.workItemId],
        ),
      ),
    ];
    const blocked = new Set(
      workItemIds.length === 0
        ? []
        : await this.deps.workItemBlockRepo.listIdsWithOpenBlockers(
            workItemIds,
            tx,
          ),
    );
    const now = this.deps.timeProvider.now();
    for (const each of promoted) {
      if (each.isFollowUp) {
        await this.admitFollowUp(each, now, tx);
        continue;
      }
      const visit =
        each.pipelineRunId === null
          ? null
          : await this.deps.taskPipelineRun.findVisitBaseBranch(each.id, tx);
      const admitted = each.admit({
        blocked:
          visit === null &&
          each.workItemId !== null &&
          blocked.has(each.workItemId),
        baseBranch: visit?.baseBranch ?? null,
        now,
      });
      await this.deps.taskRepo.save(admitted.task, tx);
      if (admitted.run) {
        const run = await this.deps.taskRunRepo.create(admitted.run, tx);
        this.deps.workNotifier.enqueued(run.projectId);
      }
    }
  }

  /**
   * A follow-up let in by promotion: it never waits for its work item
   * (decision 28 of `docs/plans/conversations-never-end.md`), and waits for
   * its turn (`waiting_for_turn`) while another Task of its conversation
   * has the floor; otherwise its first run starts where the Task it
   * follows left off.
   */
  private async admitFollowUp(
    task: TaskEntity,
    now: Date,
    tx: DbExecutor,
  ): Promise<void> {
    const live =
      task.conversationId === null
        ? []
        : await this.deps.taskRepo.listLiveByConversationId(
            task.conversationId,
            tx,
          );
    const turnRunning = live.some(
      (each) => each.id !== task.id && holdsFloor(each),
    );
    const base =
      task.previousTaskId === null || turnRunning
        ? {}
        : await followUpRunBase(task.previousTaskId, this.deps, tx);
    const admitted = task.admit({ blocked: false, turnRunning, ...base, now });
    await this.deps.taskRepo.save(admitted.task, tx);
    if (admitted.run) {
      const run = await this.deps.taskRunRepo.create(admitted.run, tx);
      this.deps.workNotifier.enqueued(run.projectId);
    }
  }
}
