import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";

/**
 * How long an ended pipeline run is kept, from `completed_at` (decision 16 of
 * docs/plans/pipelines-without-work-items.md). A daily job deletes older
 * ended runs with their step Tasks, whether or not the run has a work item.
 * It never touches an open run, nor a run one of whose step Tasks another
 * Task outside the run continues (`previous_task_id`), as the scheduled-Task
 * prune keeps a continued Task.
 */
export const PIPELINE_RUN_RETENTION_DAYS = 30;

const MS_PER_DAY = 24 * 60 * 60 * 1_000;

/** Runs that ended before this are let go. */
export const pipelineRunsEndedBefore = (now: Date): Date =>
  new Date(now.getTime() - PIPELINE_RUN_RETENTION_DAYS * MS_PER_DAY);

/** An ended run the retention rule lets go. */
export type PrunablePipelineRun = {
  id: UuidV7;
  projectId: UuidV7;
  /** The Slack thread that owns the run, if any. */
  slackThreadId: UuidV7 | null;
};

/** A prunable run locked for deletion, with its locked step Tasks. */
export type LockedPrunablePipelineRun = PrunablePipelineRun & {
  taskIds: UuidV7[];
  /** The step Tasks' conversations, each once. */
  conversationIds: UuidV7[];
};
