import type { AnyJsonValue } from "@scarn/core/common/contracts/json";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TaskRunStatus } from "../contracts/task-run-terms";

/** What read models show of a Task run, without its Task's instructions. */
export type TaskRunSnapshot = {
  id: UuidV7;
  /** Liveness overlay applied, the same as `TaskRunEntity.status`. */
  status: TaskRunStatus;
  startedAt: Date | null;
  completedAt: Date | null;
  workBranch: string | null;
  sessionRestored: boolean | null;
  /** The run's result when its id was asked for in `resultTaskRunIds`; else null. */
  resultJson: AnyJsonValue | null;
};

/** How a Task run ended so far: what the pipeline engine reads of it. */
export type TaskRunOutcome = {
  id: UuidV7;
  /** Liveness overlay applied, the same as `TaskRunEntity.status`. */
  status: TaskRunStatus;
  resultJson: AnyJsonValue | null;
  errorJson: AnyJsonValue | null;
  workBranch: string | null;
};

/**
 * Reads lean views of Task runs from `task_runs` alone, never joined to
 * their Task. Snapshots read `result_json` only for the runs whose result
 * the caller shows.
 */
export type TaskRunSnapshotReader = {
  /** The snapshots of the runs that exist, in no particular order. */
  loadMany(
    taskRunIds: readonly UuidV7[],
    resultTaskRunIds: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<TaskRunSnapshot[]>;
  /** The outcomes of the runs that exist, in no particular order. */
  loadOutcomes(
    taskRunIds: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<TaskRunOutcome[]>;
};
