import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { WorkItemId } from "@scarn/core/work-items/work-item/contracts/work-item-id";
import type {
  LockedPrunablePipelineRun,
  PrunablePipelineRun,
} from "@scarn/core/pipeline-executions/pipeline-run-retention/domain/pipeline-run-retention";
import type {
  AttemptSnapshot,
  Lane,
  LaneGroup,
  LaneGroupPatch,
  LanePatch,
  NewAttempt,
  RunAttempt,
  VisitTask,
} from "../domain/engine/types";
import type { PipelineRunEntity } from "../domain/pipeline-run-entity";
import type { NodeVisitEntity } from "../domain/node-visit-entity";

/**
 * Everything a run recorded: its attempts (oldest first, always at least one
 * for a run that exists; the last is the latest), its visits, lanes and the runs of its step
 * visits' Tasks (`visitTasks`, oldest first per visit).
 */
export type PipelineRunHistory = {
  attempts: RunAttempt[];
  visits: NodeVisitEntity[];
  laneGroups: LaneGroup[];
  lanes: Lane[];
  visitTasks: VisitTask[];
};

/**
 * What a visit's thread needs before reading Tasks: the run's project, and
 * the visit (null when the run has no such visit) with its Task's latest run.
 */
export type VisitThreadAnchor = {
  projectId: UuidV7;
  visit: {
    id: UuidV7;
    nodeId: string;
    latestTaskRunId: UuidV7 | null;
  } | null;
};

export type ConversationVisitRef = {
  pipelineRunId: UuidV7;
  visitId: UuidV7;
  nodeId: string;
  pipelineGraphVersionId: UuidV7;
};

/**
 * The run aggregate's storage: the `pipeline_runs` row plus its attempts, visits,
 * lane groups and lanes. A step visit points at its Task
 * (`node_visits.task_id`); its attempts are that Task's runs. Writes are one
 * row at a time so `advance` can apply the engine's commands in order.
 */
export type PipelineRunRepo = {
  load(id: UuidV7, dbExecutor?: DbExecutor): Promise<PipelineRunEntity | null>;
  /** The runs with these ids that exist, in no particular order. */
  loadMany(
    ids: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<PipelineRunEntity[]>;
  /** `SELECT … FOR UPDATE` on the run row; needs a transaction. */
  lock(id: UuidV7, dbExecutor: DbExecutor): Promise<PipelineRunEntity | null>;
  /**
   * `SELECT … FOR UPDATE` on the `automation_schedules` row that owns runs;
   * its `max`/`waiting`, or null when there is no such schedule.
   */
  lockScheduleOwner(
    scheduleId: UuidV7,
    dbExecutor: DbExecutor,
  ): Promise<{ max: number; waiting: number } | null>;
  lockEventRuleOwner(
    eventRuleId: UuidV7,
    scope: string,
    dbExecutor: DbExecutor,
  ): Promise<{ max: number; waiting: number } | null>;
  listOpenByEventRuleId(
    eventRuleId: UuidV7,
    scope: string,
    dbExecutor: DbExecutor,
  ): Promise<PipelineRunEntity[]>;
  /** The schedule's open runs (started or held), oldest first. */
  listOpenByScheduleId(
    scheduleId: UuidV7,
    dbExecutor: DbExecutor,
  ): Promise<PipelineRunEntity[]>;
  /** The latest `scheduledFor` of the schedule's succeeded runs. */
  findLatestSucceededScheduledFor(
    scheduleId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<Date | null>;
  create(
    run: PipelineRunEntity,
    dbExecutor?: DbExecutor,
  ): Promise<PipelineRunEntity>;
  save(
    run: PipelineRunEntity,
    dbExecutor?: DbExecutor,
  ): Promise<PipelineRunEntity>;
  listByWorkItemAndPipelineGraphId(
    workItemId: WorkItemId,
    pipelineGraphId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<PipelineRunEntity[]>;
  /**
   * Deletes every run for a work item under one pipeline, with its visits
   * and lanes. The visits' Tasks belong to `TaskRepo` and are left in place;
   * their ids are returned so the caller can pass them to
   * `TaskRepo.deleteMany`.
   */
  deleteByWorkItemAndPipelineGraphId(
    workItemId: WorkItemId,
    pipelineGraphId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<UuidV7[]>;
  /** Like `deleteByWorkItemAndPipelineGraphId`, for every run in the project. */
  deleteByProjectId(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<UuidV7[]>;
  /**
   * Up to `limit` ended runs whose `completed_at` is before `endedBefore`,
   * oldest first, that no Task outside the run continues (`previous_task_id`
   * pointing at one of its step Tasks). See `pipeline-run-retention.ts`.
   */
  listPrunable(
    endedBefore: Date,
    limit: number,
    dbExecutor?: DbExecutor,
  ): Promise<PrunablePipelineRun[]>;
  /**
   * The given runs the rule still lets go, locked for update with their step
   * Tasks (`tasks.pipeline_run_id`) until the transaction ends. Runs another
   * transaction holds are skipped. The outside-follow-up check runs again
   * once the Tasks are locked, so none can arrive before the delete.
   */
  lockPrunable(
    ids: readonly UuidV7[],
    endedBefore: Date,
    dbExecutor: DbExecutor,
  ): Promise<LockedPrunablePipelineRun[]>;
  /**
   * Deletes the runs with their visits, lanes and questions, and, by
   * cascade from `tasks.pipeline_run_id`, their step Tasks with those Tasks'
   * runs. Returns the number of runs deleted.
   */
  deleteMany(ids: readonly UuidV7[], dbExecutor: DbExecutor): Promise<number>;
  /** The run that owns the Task `taskId` (`tasks.pipeline_run_id`); null for a standalone Task. */
  findRunIdByTaskId(
    taskId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<UuidV7 | null>;
  /** The run that owns the Task `taskId` (`tasks.pipeline_run_id`), and who started it; null for a standalone Task. */
  findRunStarterByTaskId(
    taskId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<{ pipelineRunId: UuidV7; startedByUserId: UuidV7 | null } | null>;
  /** The run and node of the visit that queued the TaskRun `taskRunId`; null for a standalone Task. */
  findNodeIdByTaskRunId(
    taskRunId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<{ pipelineRunId: UuidV7; nodeId: string } | null>;
  /** One query: null when the run doesn't exist. */
  findVisitThreadAnchor(
    pipelineRunId: UuidV7,
    visitId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<VisitThreadAnchor | null>;
  /** The visit whose Task's conversation this is; null for one no visit's Task has. */
  findVisitByConversationId(
    conversationId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<ConversationVisitRef | null>;
  /**
   * Throws `PIPELINE_RUN_HISTORY_UNREADABLE` when one of the run's attempts,
   * lanes or visits doesn't read, so advancing, rerunning or overruling it fails
   * clearly instead of acting on a partial history.
   */
  loadHistory(
    pipelineRunId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<PipelineRunHistory>;
  /**
   * Batched `loadHistory`; ids with no run map to an empty history. A run
   * whose history doesn't read is logged and left out of the map rather than
   * failing the batch.
   */
  loadHistories(
    pipelineRunIds: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<Map<UuidV7, PipelineRunHistory>>;
  /**
   * Adds the row of an attempt that is starting, with no snapshot. Write the
   * previous attempt's snapshot first (`writeAttemptSnapshot`).
   */
  insertAttempt(
    pipelineRunId: UuidV7,
    attempt: NewAttempt,
    dbExecutor?: DbExecutor,
  ): Promise<void>;
  /**
   * Records how `attempt` (the history's last) ended. Attempt 1 has no row
   * yet, so this inserts it from `attempt`; a later attempt's row is updated.
   * Throws `PIPELINE_RUN_ATTEMPT_SNAPSHOT_EXISTS` when the attempt already
   * has a snapshot: it is written once.
   */
  writeAttemptSnapshot(
    pipelineRunId: UuidV7,
    attempt: NewAttempt,
    snapshot: AttemptSnapshot,
    dbExecutor?: DbExecutor,
  ): Promise<void>;
  insertVisit(visit: NodeVisitEntity, dbExecutor?: DbExecutor): Promise<void>;
  updateVisit(visit: NodeVisitEntity, dbExecutor?: DbExecutor): Promise<void>;
  insertLaneGroup(
    pipelineRunId: UuidV7,
    group: LaneGroup,
    lanes: readonly Lane[],
    dbExecutor?: DbExecutor,
  ): Promise<void>;
  updateLaneGroup(
    groupId: UuidV7,
    patch: LaneGroupPatch,
    dbExecutor?: DbExecutor,
  ): Promise<void>;
  /** Adds a lane to an existing group. */
  insertLane(lane: Lane, dbExecutor?: DbExecutor): Promise<void>;
  updateLane(
    laneId: UuidV7,
    patch: LanePatch,
    dbExecutor?: DbExecutor,
  ): Promise<void>;
  /** Points a step visit at the Task its first run created. */
  setVisitTask(
    visitId: UuidV7,
    taskId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<void>;
  /** Points a keyed step visit at its conversation (`node_visits.conversation_id`). */
  setVisitConversation(
    visitId: UuidV7,
    conversationId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<void>;
  /**
   * The conversation's held visits, oldest first: keyed step visits still
   * `active` with no Task, waiting for the conversation's turn.
   */
  listHeldVisits(
    conversationId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<HeldVisitRef[]>;
};

/** A held visit and the run it belongs to. */
export type HeldVisitRef = { pipelineRunId: UuidV7; visitId: UuidV7 };
