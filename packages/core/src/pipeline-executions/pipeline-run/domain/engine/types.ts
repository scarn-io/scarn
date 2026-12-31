/**
 * Plain-data types for the pure pipeline engine: the run state `decide`
 * reads (an in-memory mirror of the runtime tables), the events it handles
 * and the commands it returns for the transactional layer to apply.
 */
import type { JsonObject, JsonValue } from "@scarn/shared-core/pipelines";
import type { TaskRunStatus } from "@scarn/core/tasks/task-run/contracts/task-run-terms";
import type {
  AttemptLanes,
  RunAttemptKind,
} from "../../contracts/pipeline-run-attempt";
import {
  type EngineError,
  type VisitTransition,
  type Routing,
} from "../../contracts/pipeline-run-routing";

export type RunStatus =
  "active" | "waiting" | "succeeded" | "failed" | "cancelled";

export type NodeKind = "step" | "wait" | "succeed" | "fail";

export type VisitStatus =
  "active" | "waiting" | "succeeded" | "failed" | "cancelled" | "superseded";

export type LaneGroupStatus = "open" | "merged" | "failed";

export type LaneStatus =
  "pending" | "active" | "arrived" | "ended" | "failed" | "cancelled";

export type ToleratedFailures = { count: number } | { percent: number };

export interface RunInfo {
  /** A rule's resolved fallback for steps without an explicit node key. */
  conversationKey?: string | null;
  id: string;
  /** The run's latest attempt, from 1 (ADR 0044). */
  attemptNumber: number;
  status: RunStatus;
  endNodeId: string | null;
  error: EngineError | null;
  cancelledByUserId: string | null;
  completedAt: string | null;
  /** The args of the succeed node that completed the run; null until it succeeds, and when a new attempt reopens it. */
  output: JsonObject | null;
}

/** The start of a run attempt: its number, what started it, who and when. */
export interface NewAttempt {
  number: number;
  kind: RunAttemptKind;
  /** The visit re-run, steered or overruled; null for `start`. */
  fromVisitId: string | null;
  /** Null when an automation started the run. */
  startedByUserId: string | null;
  startedAt: string;
}

/** How a run attempt ended, recorded when the next one starts. */
export interface AttemptSnapshot extends Pick<
  RunInfo,
  | "status"
  | "endNodeId"
  | "cancelledByUserId"
  | "completedAt"
  | "error"
  | "output"
> {
  lanes: AttemptLanes;
}

/** A run attempt. `snapshot` is null on the latest one: the run holds its state. */
export interface RunAttempt extends NewAttempt {
  snapshot: AttemptSnapshot | null;
}

export interface Visit {
  id: string;
  /** The run attempt that created the visit. */
  attemptNumber: number;
  /** The run attempt that superseded the visit; null when none did, or it was before attempts were recorded. */
  supersededInAttempt: number | null;
  /** The visit's status until `supersededInAttempt` superseded it. */
  statusBeforeSuperseded: VisitStatus | null;
  nodeId: string;
  nodeKind: NodeKind;
  laneId: string | null;
  fromVisitId: string | null;
  fromLaneGroupId: string | null;
  transition: VisitTransition;
  routing: Routing | null;
  status: VisitStatus;
  input: JsonObject;
  /** A step visit's Task, set when its first run is queued; null for other visits. */
  taskId: string | null;
  resultTaskId: string | null;
  result: JsonValue | null;
  error: EngineError | null;
  createdByUserId: string | null;
  resolvedByUserId: string | null;
  resolvedAt: string | null;
  createdAt: string;
  completedAt: string | null;
  /**
   * The step visit's conversation, read-only: a keyed step's
   * (`node_visits.conversation_id`, set when it is entered), else its Task's
   * (`tasks.conversation_id`). A keyed visit that is `active` with a
   * conversation and no Task is held: it waits for the conversation's turn.
   */
  conversationId: string | null;
}

export interface LaneGroup {
  id: string;
  /** `each`: one lane per item; `all`: one lane per route taken by a `match: "all"` node. */
  kind: "each" | "all";
  parentLaneId: string | null;
  spawnedByVisitId: string;
  /** How many lanes the split spawned: the denominator for percent `toleratedFailures`. */
  laneCount: number;
  maxConcurrency: number | null;
  toleratedFailures: ToleratedFailures;
  status: LaneGroupStatus;
}

export interface Lane {
  id: string;
  laneGroupId: string;
  /** The lane's position in its group: the item's index, the taken route's position, or the next free index for a continuation lane. */
  index: number;
  /** The item of an item lane; null for `all` and continuation lanes. */
  item: JsonValue | null;
  /** The route that started the lane; `merge` for a continuation lane. */
  route: VisitTransition;
  /** `split`: spawned by the split; `merge`: the continuation of a partial merge. */
  origin: "split" | "merge";
  status: LaneStatus;
  /** The merge node the lane arrived at with a `partial` route; cleared by a rerun. */
  arrivedAtNodeId: string | null;
  /** The args the lane supplied to the merge. */
  arrivalArgs: JsonObject | null;
  /** The visit whose `partial` route arrived; null when a nested merge carried the lane there. */
  arrivedFromVisitId: string | null;
  arrivalTransition: VisitTransition | null;
  /** The merge visit the lane's arrival went into, once the merge fired. */
  mergedIntoVisitId: string | null;
}

/** A change to a lane group. */
export type LaneGroupPatch = Partial<Pick<LaneGroup, "status" | "laneCount">>;

/** A change to a lane; `null` clears an arrival field. */
export type LanePatch = Partial<
  Pick<
    Lane,
    | "status"
    | "arrivedAtNodeId"
    | "arrivalArgs"
    | "arrivedFromVisitId"
    | "arrivalTransition"
    | "mergedIntoVisitId"
  >
>;

/** A run on a step visit's Task; `attemptNumber` is its 1-based place among the Task's runs and `taskId` its run id. */
export interface VisitTask {
  visitId: string;
  attemptNumber: number;
  taskId: string;
}

/** The parts of a Task the engine reads. */
export interface TaskInfo {
  id: string;
  status: TaskRunStatus;
  result: JsonValue | null;
  error: JsonValue | null;
  workBranch: string | null;
}

export type QuestionStatus = "open" | "answered" | "not_needed";

/**
 * A question a wait visit is waiting on (`node_visit_questions`). On a run
 * with a work item it is mirrored as a work item comment (`commentId`).
 */
export interface VisitQuestion {
  id: string;
  visitId: string;
  commentId: string | null;
  body: string;
  answerBody: string | null;
  status: QuestionStatus;
  answerCommentId: string | null;
  answeredByUserId: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface RunState {
  run: RunInfo;
  /** The run's validated input, read by `run.input` references. */
  input: JsonObject;
  visits: Visit[];
  laneGroups: LaneGroup[];
  lanes: Lane[];
  visitTasks: VisitTask[];
  tasks: TaskInfo[];
  questions: VisitQuestion[];
}

export type EngineEvent =
  | { type: "start" }
  /**
   * `taskId` is the visit's Task; `taskRunId` the run whose end changed it.
   * `result` is set when a person ended the Task's conversation while it
   * waited: the Task's own result, not its run's.
   */
  | {
      type: "task_succeeded";
      taskId: string;
      taskRunId: string;
      result?: JsonValue;
    }
  /** A timeout or abandoned lease arrives as `error.name` `Scarn.Timeout` / `Scarn.HeartbeatTimeout`. */
  | {
      type: "task_failed";
      taskId: string;
      taskRunId: string;
      error?: { name?: string; message?: string; cause?: JsonValue };
    }
  /** The agent ended its turn and handed the conversation to a person; `message` is its final message. */
  | { type: "task_waiting"; taskId: string; taskRunId: string; message: string }
  | { type: "task_cancelled"; taskId: string; taskRunId: string }
  /** A person's reply resumed the waiting Task; `taskRunId` is the continuation it queued. */
  | { type: "task_resumed"; taskId: string; taskRunId: string }
  /**
   * The step visit's first run created no Task: its step's concurrency group
   * on the work item was full. The visit fails with `error`. `group` names
   * the first full group in lock order (`scope` null when project-wide).
   */
  | {
      type: "task_dropped";
      visitId: string;
      group?: {
        kind: "step" | "named" | "schedule" | "event_rule" | "chat";
        name: string;
        scope: string | null;
      };
      error: { name: string; message: string; cause?: JsonValue };
    }
  /** A person chose `action` on a waiting decision visit; `body` is their text, already trimmed (null when empty). */
  | {
      type: "decision_made";
      visitId: string;
      action: string;
      body: string | null;
      userId: string;
    }
  | {
      type: "question_answered";
      questionId: string;
      userId: string;
      /** `commentId`: the reply comment on the work item; null on a run with none. */
      answer: { commentId: string | null; body: string };
    }
  | { type: "rerun_from"; visitId: string; userId: string; message?: string }
  /** A person changed which routes a succeeded step visit took. */
  | {
      type: "route_overruled";
      visitId: string;
      /** The full set of routes to take. Exactly one for `match: "first"`. */
      routes: VisitTransition[];
      reason: string;
      userId: string;
      /** "accept": take routes with missing args; "reject": refuse them; "reject_code_step": refuse because a target is a code step. */
      missingArgs: "accept" | "reject" | "reject_code_step";
    }
  | { type: "cancel"; userId: string | null };

/** A TaskRun to insert on its visit's Task; the visit's first run creates the Task. */
export interface QueuedTask {
  id: string;
  /** The visit's Task; a new id when this is the visit's first run. */
  taskId: string;
  visitId: string;
  stepKey: string;
  input: JsonObject;
  previousTaskId: string | null;
  baseBranch: string | null;
  executionTimeoutSeconds: number | null;
  heartbeatSeconds: number | null;
  message: string | null;
  /**
   * A keyed step's resolved `conversation.key`: the Task goes into the
   * project's conversation with that key, or the visit is held until the
   * conversation's turn. Null for a step that names no conversation.
   */
  conversationKey: string | null;
}

export type VisitPatch = Partial<
  Pick<
    Visit,
    | "status"
    | "supersededInAttempt"
    | "statusBeforeSuperseded"
    | "routing"
    | "resultTaskId"
    | "result"
    | "error"
    | "resolvedByUserId"
    | "resolvedAt"
    | "completedAt"
  >
>;

export type RunPatch = Partial<Omit<RunInfo, "id">>;

export type QuestionPatch =
  | {
      status: "answered";
      answerCommentId: string | null;
      answerBody: string;
      answeredByUserId: string;
      resolvedAt: string;
    }
  | { status: "not_needed"; resolvedAt: string };

/**
 * One write. Commands are ordered so that applying them in sequence never
 * inserts a row before the rows it refers to.
 */
export type Command =
  /** Raises the run's attempt number; `previous` is how the attempt before it ended. */
  | {
      type: "startAttempt";
      attempt: NewAttempt;
      previous: AttemptSnapshot;
    }
  | { type: "createVisit"; visit: Visit }
  | { type: "updateVisit"; visitId: string; patch: VisitPatch }
  | { type: "createLaneGroup"; group: LaneGroup; lanes: Lane[] }
  | { type: "updateLaneGroup"; groupId: string; patch: LaneGroupPatch }
  | { type: "createLane"; lane: Lane }
  | { type: "updateLane"; laneId: string; patch: LanePatch }
  | { type: "queueTask"; task: QueuedTask }
  | { type: "cancelTask"; taskId: string }
  | {
      type: "askQuestion";
      questionId: string;
      commentId: string;
      visitId: string;
      body: string;
    }
  | { type: "updateQuestion"; questionId: string; patch: QuestionPatch }
  | { type: "updateRun"; patch: RunPatch };

export interface DecideOptions {
  newId: () => string;
  /** ISO timestamp used for `created_at`, `completed_at` and `resolved_at`. */
  now: string;
}

/**
 * Why `decide` ignored an event. `stale`: it refers to something that has
 * moved on (a late or superseded Task, a finished run). `not_waiting`: the
 * visit or question isn't waiting for this event. `invalid_decision`: the
 * decision names an unknown action or leaves out a required body.
 */
export type IgnoredKind = "stale" | "not_waiting" | "invalid_decision";

export interface Ignored {
  kind: IgnoredKind;
  message: string;
}

export const ignore = (kind: IgnoredKind, message: string): Ignored => ({
  kind,
  message,
});

export interface DecideResult {
  commands: Command[];
  /** Set when the event was a no-op, e.g. a late result for a superseded or cancelled visit. */
  ignored?: Ignored;
}

export class DecideError extends Error {
  constructor(
    readonly code:
      | "already_started"
      | "unknown_visit"
      | "invalid_visit_state"
      | "run_not_active"
      | "not_settled"
      | "route_not_overridable"
      | "unknown_route"
      | "route_unchanged"
      | "route_set_invalid"
      | "route_unsupported"
      | "route_args_missing",
    message: string,
    readonly meta?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "DecideError";
  }
}

export const ENGINE_ERRORS = {
  stepFailed: "Scarn.StepFailed",
  healthCheckFailed: "Scarn.HealthCheckFailed",
  timeout: "Scarn.Timeout",
  heartbeatTimeout: "Scarn.HeartbeatTimeout",
  maxRunsExceeded: "Scarn.MaxRunsExceeded",
  maxTurnsExceeded: "Scarn.MaxTurnsExceeded",
  concurrencyGroupFull: "Scarn.ConcurrencyGroupFull",
  conditionError: "Scarn.ConditionError",
  argsError: "Scarn.ArgsError",
  lanesFailed: "Scarn.LanesFailed",
  outputInvalid: "PIPELINE_RUN_OUTPUT_INVALID",
  conversationKeyInvalid: "PIPELINE_RUN_CONVERSATION_KEY_INVALID",
  failed: "Scarn.Failed",
} as const;
