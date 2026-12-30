import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { ProjectPermission } from "@scarn/core/projects/project/contracts/project-permission";
import type { TaskEntity } from "@scarn/core/tasks/task/domain/task-entity";
import type { TaskRunEntity } from "../domain/task-run-entity";
import type { TaskRunStatus } from "../contracts/task-run-terms";

/** The lease fields of a run, as `extendLease` leaves them. */
export type TaskRunLease = {
  id: UuidV7;
  projectId: UuidV7;
  status: TaskRunStatus;
  leaseExpiresAt: Date | null;
  executionDeadlineAt: Date | null;
  lastHeartbeatAt: Date | null;
};

/**
 * A run's own `task_runs` columns, without its Task's instructions or its
 * result and error JSON. `status` has the liveness clocks applied.
 */
export type TaskRunSummary = {
  id: UuidV7;
  taskId: UuidV7;
  turn: number;
  attempt: number;
  projectId: UuidV7;
  workItemId: UuidV7 | null;
  previousTaskRunId: UuidV7 | null;
  baseBranch: string | null;
  baseCommit: string | null;
  status: TaskRunStatus;
  claimedBy: string | null;
  claimedAt: Date | null;
  lastHeartbeatAt: Date | null;
  leaseExpiresAt: Date | null;
  executionDeadlineAt: Date | null;
  startedAt: Date | null;
  completedAt: Date | null;
  workBranch: string | null;
  createdFromBranch: string | null;
  sessionRestored: boolean | null;
  createdAt: Date;
  updatedAt: Date;
};

/**
 * What a run's work-item calls are checked against: the run's claim, with
 * `status` having the liveness clocks applied, and its Task's kind, grants,
 * work item and pipeline run.
 */
export type TaskRunWorkItemAccess = {
  run: Pick<
    TaskRunEntity,
    | "id"
    | "projectId"
    | "status"
    | "claimToken"
    | "claimedByUserId"
    | "leaseExpiresAt"
  >;
  task: Pick<
    TaskEntity,
    | "id"
    | "projectId"
    | "workItemId"
    | "conversationId"
    | "pipelineRunId"
    | "kind"
    | "grants"
  >;
};

/**
 * A run's claim columns, enough to check a worker's claim and authorize it
 * against the run's project. `status` has the liveness clocks applied.
 */
export type TaskRunClaim = Pick<
  TaskRunEntity,
  | "id"
  | "projectId"
  | "taskId"
  | "status"
  | "claimToken"
  | "claimedByUserId"
  | "leaseExpiresAt"
  | "executionDeadlineAt"
>;

/**
 * The few `task_runs` columns a Task's bookkeeping reads across its runs
 * (retries, session release, the summary comment's branch). `status` has the
 * liveness clocks applied.
 */
export type TaskRunOutline = Pick<
  TaskRunEntity,
  | "id"
  | "projectId"
  | "turn"
  | "attempt"
  | "status"
  | "baseBranch"
  | "baseCommit"
  | "environmentVersionId"
  | "workBranch"
  | "headCommit"
  | "sessionObjectKey"
  | "sessionSizeBytes"
>;

/**
 * A run that holds a saved agent session, with its Task and whether that
 * Task is live (hasn't succeeded, failed or been cancelled).
 */
export type SavedTaskRunSession = Pick<
  TaskRunOutline,
  | "id"
  | "projectId"
  | "turn"
  | "attempt"
  | "sessionObjectKey"
  | "sessionSizeBytes"
> & { taskId: UuidV7; taskLive: boolean; resumeStepKey?: string };

/** Whose saved sessions `listSavedSessions` reads: a conversation's Tasks, or one Task. */
export type SavedSessionScope = { conversationId: UuidV7 } | { taskId: UuidV7 };

/**
 * What a later run of the same step carries on from an earlier one: its work
 * branch, its saved agent session and its findings.
 */
export type TaskRunArtifacts = Pick<
  TaskRunEntity,
  "id" | "workBranch" | "sessionObjectKey" | "resultJson"
>;

/** A `running` run whose execution deadline (`timeout`) or lease (`abandoned`) has passed. */
export type ExpiredTaskRun = {
  id: UuidV7;
  status: Extract<TaskRunStatus, "timeout" | "abandoned">;
};

/** How many runs `listSummariesByTaskId` returns by default. */
export const TASK_RUN_SUMMARY_LIMIT = 50;

/** A counted store or Files call's new total, or why it wasn't counted. */
export type StoreCallCountOutcome =
  | { ok: true; count: number }
  | { ok: false; reason: "limitReached" | "claimNotHeld" };

export type TaskRunRepo = {
  load(id: UuidV7, dbExecutor?: DbExecutor): Promise<TaskRunEntity | null>;
  /**
   * The run's claim columns only, from `task_runs` alone; null when there is
   * no such run. For claim checks that don't need the whole run.
   */
  loadClaim(id: UuidV7, dbExecutor?: DbExecutor): Promise<TaskRunClaim | null>;
  /**
   * The run's work branch, session key and result, from `task_runs` alone;
   * null when there is no such run. Throws `TASK_RUN_ROW_UNREADABLE` when
   * the result is unreadable.
   */
  loadArtifacts(
    id: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<TaskRunArtifacts | null>;
  /**
   * `load` with the run row locked until the transaction ends, so a worker
   * report racing a chat's Delete waits for it and then finds no run.
   */
  lock(id: UuidV7, dbExecutor: DbExecutor): Promise<TaskRunEntity | null>;
  /**
   * The runs of every Task in the conversation `conversationId`, oldest
   * first (by Task, then turn and attempt), their rows locked until the transaction ends. Taken before the
   * Task's own lock, the order worker calls (claim, yield, complete) take.
   */
  lockByConversationId(
    conversationId: UuidV7,
    dbExecutor: DbExecutor,
  ): Promise<TaskRunEntity[]>;
  listByProjectId(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<TaskRunEntity[]>;
  /** A Task's runs, oldest first (by turn, then attempt). */
  listByTaskId(
    taskId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<TaskRunEntity[]>;
  /** A Task's runs as outlines, oldest first, from `task_runs` alone. */
  listOutlinesByTaskId(
    taskId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<TaskRunOutline[]>;
  /** Whether `run`'s Task has a run after it (a later turn, or a later attempt of its turn). */
  hasLaterRun(
    run: Pick<TaskRunEntity, "taskId" | "turn" | "attempt">,
    dbExecutor?: DbExecutor,
  ): Promise<boolean>;
  /**
   * The Task's newest `limit` runs (default `TASK_RUN_SUMMARY_LIMIT`) as
   * summaries, oldest first (by turn, then attempt). Reads only `task_runs`, plus the
   * previous Task's last run when the first run is in the page.
   */
  listSummariesByTaskId(
    taskId: UuidV7,
    limit?: number,
    dbExecutor?: DbExecutor,
  ): Promise<TaskRunSummary[]>;
  /**
   * The run's claim columns and its Task's kind, grants and work item, in
   * one query, for checking a work-item call; null when there is no such
   * run. Throws `TASK_ROW_UNREADABLE` when the Task's grants are unreadable.
   */
  loadWorkItemAccess(
    id: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<TaskRunWorkItemAccess | null>;
  /**
   * Batch-loads tasks by id, in one `IN`-scoped query. No ordering
   * guarantee; fewer entities than ids are returned when some ids don't
   * exist.
   */
  loadManyByIds(
    ids: UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<TaskRunEntity[]>;
  /**
   * Up to `limit` (at most 100) of the project's `running` runs whose
   * execution deadline or lease has passed at `now`, oldest first, with the
   * status `effectiveTaskRunStatus` gives them. The claim path fails these
   * first.
   */
  listExpiredRunningIds(
    projectId: UuidV7,
    limit: number,
    now: Date,
    dbExecutor?: DbExecutor,
    workItemId?: string,
  ): Promise<ExpiredTaskRun[]>;
  create(task: TaskRunEntity, dbExecutor?: DbExecutor): Promise<TaskRunEntity>;
  claim(
    taskRunId: UuidV7,
    claim: {
      workerId: string;
      claimedByUserId: UuidV7;
      claimToken: string;
      claimedAt: Date;
      startedAt: Date;
      leaseExpiresAt: Date;
      executionDeadlineAt?: Date | null | undefined;
    },
    dbExecutor?: DbExecutor,
  ): Promise<TaskRunEntity | null>;
  /**
   * Atomically claims up to `batchSize` `queued` tasks for a
   * project in ONE statement (`UPDATE ... FROM (SELECT ... FOR UPDATE SKIP
   * LOCKED LIMIT batchSize) ... RETURNING`), replacing the old
   * "over-fetch + per-candidate optimistic `claim()`" pattern (see
   * `docs/plans/claim-step-executions-batching.md`, Phase 3). `SKIP LOCKED`
   * handles concurrent-worker races at the row-lock level — two concurrent
   * `claimBatch` calls never return overlapping ids. Each claimed row gets
   * its own random `claimToken`. A row whose `executionDeadlineAt` has
   * already passed is never claimed (excluded by this method's own `WHERE`,
   * independent of any caller-side timeout detection). `executionDeadlineAt`
   * for a row with no existing deadline but a configured
   * `executionTimeoutSeconds` is computed in SQL to agree with
   * `buildExecutionDeadlineAt` (`task-claim-helpers.ts`) for the
   * same inputs. The lease is the Task's `heartbeatSeconds` when set, else
   * `leaseDurationSeconds`. Returns the actually-claimed entities — fewer than
   * `batchSize` if fewer were available/lockable — in one batched
   * `loadManyFromRows` call regardless of how many rows were claimed.
   * `machineId` records the claiming worker's machine on each run.
   * Unless `mayWriteCode` (the claimer holds `code:write` on the project),
   * runs whose Task holds the repo grant are skipped, not failed: they wait
   * for a worker whose owner may write code (ADR 0031).
   */
  claimBatch(
    projectId: UuidV7,
    batchSize: number,
    now: Date,
    workerId: string,
    claimedByUserId: UuidV7,
    leaseDurationSeconds: number,
    dbExecutor?: DbExecutor,
    workItemId?: string,
    machineId?: string,
    mayWriteCode?: boolean,
  ): Promise<TaskRunEntity[]>;
  /**
   * Sets the run's `baseCommit`, and its `baseBranch` when given, only where
   * each is still null, while `claimToken` holds the running claim. Returns
   * the stored values afterwards; null when the claim doesn't hold.
   */
  pinBaseCommit(
    taskRunId: UuidV7,
    claimToken: string,
    pin: { baseCommit: string; baseBranch: string | null; now: Date },
    dbExecutor?: DbExecutor,
  ): Promise<{ baseCommit: string; baseBranch: string | null } | null>;
  /**
   * Sets the run's `runtimeReadyAt` to `now`, and `runtimeStartMs` to the
   * time since the claim, only where `runtimeReadyAt` is still null, while `claimToken` holds the running, unexpired claim. Returns the run
   * afterwards; null when the claim doesn't hold.
   */
  markRuntimeReady(
    taskRunId: UuidV7,
    claimToken: string,
    now: Date,
    dbExecutor?: DbExecutor,
  ): Promise<TaskRunEntity | null>;
  /**
   * Counts one project store call against the run's current claim, in one
   * statement that also checks the claim is held (running, `claimToken`
   * matches, lease not lapsed) and the count is under `limit`. The count
   * resets to 0 whenever the run is claimed again.
   */
  countStoreCall(
    taskRunId: UuidV7,
    claimToken: string,
    limit: number,
    now: Date,
    dbExecutor?: DbExecutor,
  ): Promise<StoreCallCountOutcome>;
  /**
   * `countStoreCall` for project Files calls, against the run's own
   * `filesCallCount`, which also resets whenever the run is claimed again.
   */
  countFilesCall(
    taskRunId: UuidV7,
    claimToken: string,
    limit: number,
    now: Date,
    dbExecutor?: DbExecutor,
  ): Promise<StoreCallCountOutcome>;
  /**
   * Sets the run's `environmentVersionId` to `versionId` only where it is
   * still `replacing` (null by default, so the first write wins). Returns the
   * stored value afterwards; null when the run doesn't exist.
   */
  pinEnvironmentVersion(
    taskRunId: UuidV7,
    versionId: UuidV7,
    replacing?: UuidV7 | null,
    dbExecutor?: DbExecutor,
  ): Promise<UuidV7 | null>;
  /**
   * Extends the lease of a run `claimToken` still holds: running, lease and
   * execution deadline both after `now`. The lease is the Task's
   * `heartbeatSeconds` when set, else `leaseDurationSeconds`. With `member`,
   * also requires that user's project membership to grant `permission`, so a
   * caller can authorize and heartbeat in one statement. Returns only the
   * run's lease fields, so a frequent heartbeat reads few bytes; null when
   * any condition fails.
   */
  extendLease(
    taskRunId: UuidV7,
    claimToken: string,
    lease: {
      now: Date;
      leaseDurationSeconds: number;
      member?: { userId: UuidV7; permission: ProjectPermission } | undefined;
    },
    dbExecutor?: DbExecutor,
  ): Promise<TaskRunLease | null>;
  /**
   * `reload` (default `true`) controls whether the write reads its own row(s)
   * back after the upsert. Pass `false` only when the caller already holds
   * an entity it trusts to be accurate post-write (e.g. it was loaded fresh
   * moments earlier and only locally mutated) and never reads the return
   * value for anything beyond "the write didn't throw" — in that mode `save`
   * returns the *input* entity unchanged, skipping the "did we get a row
   * back" `PersistenceError` check, and `saveMany` returns `[]`.
   */
  save(
    task: TaskRunEntity,
    dbExecutor?: DbExecutor,
    reload?: boolean,
  ): Promise<TaskRunEntity>;
  saveMany(
    tasks: TaskRunEntity[],
    dbExecutor?: DbExecutor,
    reload?: boolean,
  ): Promise<TaskRunEntity[]>;
  /**
   * Persist the object-storage location + size of the finalized log archive
   * for a task. Set after the live feed is flushed to durable storage.
   */
  setLogArchive(
    taskRunId: UuidV7,
    archive: { storeRef: string; sizeBytes: number },
    dbExecutor?: DbExecutor,
  ): Promise<void>;
  /**
   * Read the finalized log archive metadata, or null when no archive exists yet
   * (the step has not completed, or had no logs).
   */
  getLogArchive(
    taskRunId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<{ storeRef: string; sizeBytes: number } | null>;
  /**
   * Null out the archive columns (`log_archive_store_ref`,
   * `log_archive_size_bytes`, `log_archived_at`) for every task whose
   * archive has aged past the retention window as of `now` (archived-at strictly
   * older than `now - retentionDays`). This mirrors the S3 lifecycle deletion in
   * the database so the live archive endpoint 404s for expired archives and so a
   * subsequent reconciliation no longer counts them. Returns the number of rows
   * cleared. Idempotent: already-cleared rows (null store ref) are skipped.
   * Limited to `orgId`'s projects when given.
   */
  clearExpiredLogArchives(
    now: Date,
    retentionDays: number,
    dbExecutor?: DbExecutor,
    orgId?: UuidV7,
  ): Promise<number>;
  /**
   * Null out `session_object_key` and `session_size_bytes` on the given runs,
   * so they stop being restored and counted. Does not touch object storage.
   */
  clearSessions(ids: UuidV7[], dbExecutor?: DbExecutor): Promise<void>;
  /**
   * The runs in `scope` that hold a saved session, oldest first (by Task
   * creation, then turn and attempt), from `task_runs` and `tasks`.
   */
  listSavedSessions(
    scope: SavedSessionScope,
    dbExecutor?: DbExecutor,
  ): Promise<SavedTaskRunSession[]>;
  /**
   * Null out the session columns of every run whose saved session has aged
   * past the retention window as of `now` (`completed_at` at or before
   * `now - retentionDays`), mirroring the `tasks/` lifecycle rule. Returns
   * the number of rows cleared. Limited to `orgId`'s projects when given.
   */
  clearExpiredSessions(
    now: Date,
    retentionDays: number,
    dbExecutor?: DbExecutor,
    orgId?: UuidV7,
  ): Promise<number>;
  /**
   * Deletes the given runs outright, cascading (via FK
   * `onDelete: "cascade"`) to their log lines, artifacts and artifact
   * resolutions. Leaves their Tasks in place (see
   * `TaskRepo.deleteMany`). Does not touch object storage: any artifact bodies
   * already written there are left behind. Returns the number of runs
   * actually deleted.
   */
  deleteMany(ids: UuidV7[], dbExecutor?: DbExecutor): Promise<number>;
  /**
   * `deleteMany` for every run in the project, pipeline-linked or not.
   */
  deleteByProjectId(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<number>;
};
