import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type {
  ConcurrencyGroupEntity,
  ConcurrencyGroupKind,
  ConcurrencyGroupPer,
} from "@scarn/core/pipeline-definitions/concurrency-group/domain/concurrency-group-entity";
import type {
  PrunableScheduledTask,
  ScheduledTaskRetentionPolicy,
} from "@scarn/core/tasks/scheduled-task-retention/domain/scheduled-task-retention";
import type { TaskEntity, TaskStatus } from "../domain/task-entity";

/**
 * One instance of a concurrency group: the group row (`groupId`, with its
 * kind, name, `per` and limit as stored) and the `scope`, the value of its
 * `per` its Tasks share (a work item ID, or `''` project-wide). Its Tasks
 * are those with a membership of the group at that scope. A null `max` sets
 * no limit.
 */
export type ConcurrencyGroupKey = {
  groupId: UuidV7;
  projectId: UuidV7;
  kind: ConcurrencyGroupKind;
  name: string;
  per: ConcurrencyGroupPer;
  scope: string;
  max: number | null;
  waiting: number | null;
};

/** One Task of a conversation, as the conversation's transcript names it. */
export type ConversationTaskRecord = {
  id: UuidV7;
  status: TaskStatus;
  name: string | null;
  maxTurns: number | null;
  hasResultSchema: boolean;
  /** The step visit that created the Task; null outside a pipeline. */
  visitId: UuidV7 | null;
  createdAt: Date;
};

/**
 * A Task's place in one instance of a concurrency group: the group row and
 * the Task's value for its `per` (the work item ID, or `''` project-wide).
 */
export type TaskMembership = {
  group: ConcurrencyGroupEntity;
  scope: string;
};

/** The group instance a membership places its Task in. */
export const concurrencyGroupKeyOf = ({
  group,
  scope,
}: TaskMembership): ConcurrencyGroupKey => ({
  groupId: group.id,
  projectId: group.projectId,
  kind: group.kind,
  name: group.name,
  per: group.per,
  scope,
  max: group.limit?.max ?? null,
  waiting: group.limit?.waiting ?? null,
});

/**
 * The Task columns its runs' worker context reads: who started it, its
 * conversation and step definition, its grants and turns, its
 * environment selection, and its chat config.
 */
export type TaskRunFacts = Pick<
  TaskEntity,
  | "id"
  | "workItemId"
  | "stepDefinitionId"
  | "conversationId"
  | "previousTaskId"
  | "startedByScheduleId"
  | "grants"
  | "grantRequests"
  | "maxTurns"
  | "environmentSelection"
  | "chatConfig"
>;

export type TaskRepo = {
  load(id: UuidV7, dbExecutor?: DbExecutor): Promise<TaskEntity | null>;
  /** The Task's project, reading only `project_id`; null when it doesn't exist. */
  loadProjectId(id: UuidV7, dbExecutor?: DbExecutor): Promise<UuidV7 | null>;
  /**
   * What the Task contributes to its runs' worker context, reading only
   * those columns; null when it doesn't exist. Throws `TASK_ROW_UNREADABLE`
   * when its grants or environment selection are unreadable.
   */
  loadRunFacts(
    id: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<TaskRunFacts | null>;
  /** Locks the Task row until the transaction ends. */
  lock(id: UuidV7, dbExecutor: DbExecutor): Promise<TaskEntity | null>;
  /**
   * The status of each given work item's newest Task, in one query, with its
   * latest run's liveness clocks applied. Items that have never had a Task
   * have no entry.
   */
  loadLatestStatusByWorkItemIds(
    workItemIds: UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<Map<UuidV7, TaskStatus>>;
  create(task: TaskEntity, dbExecutor?: DbExecutor): Promise<TaskEntity>;
  /**
   * Stores the new Task's concurrency group memberships, in the transaction
   * that created it. Writing none is a no-op.
   */
  addMemberships(
    task: Pick<TaskEntity, "id" | "projectId">,
    memberships: readonly TaskMembership[],
    dbExecutor: DbExecutor,
  ): Promise<void>;
  /**
   * The group instances the Task is a member of, with each group's stored
   * row (deleted or not), ordered by group ID.
   */
  listMemberships(
    taskId: UuidV7,
    dbExecutor: DbExecutor,
  ): Promise<ConcurrencyGroupKey[]>;
  /**
   * The `scheduledFor` of the latest succeeded Task the schedule started;
   * null when none has succeeded.
   */
  findLatestSucceededScheduledFor(
    scheduleId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<Date | null>;
  /**
   * Up to `limit` ended Tasks, across every schedule, that `policy` lets go
   * (see `scheduled-task-retention.ts`), oldest `scheduledFor` first. Never
   * returns a Task with a conversation, one another Task's
   * `previous_task_id` points at, or one a node visit points at.
   */
  listPrunableScheduled(
    policy: ScheduledTaskRetentionPolicy,
    limit: number,
    dbExecutor?: DbExecutor,
  ): Promise<PrunableScheduledTask[]>;
  /**
   * The given Tasks that `policy` still lets go, locked for update until the
   * transaction ends. Rows another transaction holds are skipped. The rule
   * is checked again after the lock, which also keeps new references
   * (`previous_task_id`, node visits) from arriving before the delete.
   */
  lockPrunableScheduled(
    ids: UuidV7[],
    policy: ScheduledTaskRetentionPolicy,
    dbExecutor: DbExecutor,
  ): Promise<PrunableScheduledTask[]>;
  /**
   * Takes the transaction-scoped advisory locks of the concurrency group
   * instances, each once, sorted by lock key (`inLockOrder`), so arrivals,
   * retries and promotions in them take turns and never deadlock.
   */
  lockConcurrencyGroups(
    groups: readonly ConcurrencyGroupKey[],
    dbExecutor: DbExecutor,
  ): Promise<void>;
  /**
   * Takes the instance's advisory lock only if no other transaction holds
   * it, without waiting; true when taken. For a lock outside sorted order.
   */
  tryLockConcurrencyGroup(
    group: ConcurrencyGroupKey,
    dbExecutor: DbExecutor,
  ): Promise<boolean>;
  /**
   * The `waiting_for_concurrency_slot` Tasks in any of the group instances,
   * each with every group instance it's in. Takes no locks.
   */
  listWaitingMemberships(
    groups: readonly ConcurrencyGroupKey[],
    dbExecutor: DbExecutor,
  ): Promise<Map<UuidV7, ConcurrencyGroupKey[]>>;
  /**
   * Takes the transaction-scoped advisory lock on a Task's spawned work
   * items, so its agent's creates take turns counting against the caps.
   */
  lockSpawnedWorkItems(taskId: UuidV7, dbExecutor: DbExecutor): Promise<void>;
  /**
   * The Tasks with a membership of the group instance that haven't ended,
   * oldest first.
   */
  listLiveInConcurrencyGroup(
    group: ConcurrencyGroupKey,
    dbExecutor: DbExecutor,
  ): Promise<TaskEntity[]>;
  /**
   * The `waiting_for_concurrency_slot` Tasks in any of the group instances,
   * oldest first, locked for update; rows another transaction holds (one
   * cancelling them) are skipped.
   */
  lockWaitingInConcurrencyGroups(
    groups: readonly ConcurrencyGroupKey[],
    dbExecutor: DbExecutor,
  ): Promise<TaskEntity[]>;
  /**
   * The `waiting_for_work` Tasks on the given work items, locked for update
   * until the transaction ends, so two changes that each free the same Task
   * take turns and see each other's writes.
   */
  lockWaitingForWorkByWorkItemIds(
    workItemIds: UuidV7[],
    dbExecutor: DbExecutor,
  ): Promise<TaskEntity[]>;
  /**
   * The conversation's latest Task (newest by `created_at`, then id), locked
   * for update until the transaction ends; null when no Task belongs to it.
   */
  lockByConversationId(
    conversationId: UuidV7,
    dbExecutor: DbExecutor,
  ): Promise<TaskEntity | null>;
  /** The conversation's latest Task, as `lockByConversationId` picks it, without a lock. */
  findLatestByConversationId(
    conversationId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<TaskEntity | null>;
  /**
   * The conversation's Tasks that haven't ended, oldest first: the one with
   * the floor and a follow-up waiting to start. Reads without locks.
   */
  listLiveByConversationId(
    conversationId: UuidV7,
    dbExecutor: DbExecutor,
  ): Promise<TaskEntity[]>;
  /** Each conversation's latest Task status; conversations with no Task are absent. */
  findLatestStatusByConversationIds(
    conversationIds: UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<Map<UuidV7, TaskStatus>>;
  /**
   * Every Task in the conversation, oldest first, with its effective status
   * and the step visit that created it (null outside a pipeline).
   */
  listConversationTasks(
    conversationId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<ConversationTaskRecord[]>;
  /** The ids of every Task in the conversation, oldest first. */
  listIdsByConversationId(
    conversationId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<UuidV7[]>;
  /**
   * Writes the Task's `status`, `resultJson`, `errorJson`, conversation,
   * `maxTurns`, grants and held work item changes.
   */
  save(task: TaskEntity, dbExecutor?: DbExecutor): Promise<TaskEntity>;
  /**
   * Deletes the given Tasks, cascading to their runs (and through them to
   * log lines, artifacts and artifact resolutions). Callers first remove
   * anything that restrict-references them (`node_visits.task_id`). A Task
   * that is another Task's `previous_task_id` can only go in the same call
   * as that Task. Returns the number deleted.
   */
  deleteMany(ids: UuidV7[], dbExecutor?: DbExecutor): Promise<number>;
  /** `deleteMany` for every Task in the project. */
  deleteByProjectId(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<number>;
};
