import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TaskRunStatus } from "@scarn/core/tasks/task-run/domain/task-run-entity";
import type { NodeKind, VisitStatus } from "../domain/engine/types";
import type { PipelineRunStatus } from "../domain/pipeline-run-entity";

/** A stored error's `name` and `message`; either is "" when it isn't a string. */
export type PipelineRunSummaryError = { name: string; message: string };

/** One visit of a run summary. */
export type PipelineRunSummaryVisit = {
  id: UuidV7;
  nodeId: string;
  nodeKind: NodeKind;
  status: VisitStatus;
  error: PipelineRunSummaryError | null;
  /** The status of the visit's latest Task run, liveness overlay applied; null when it has none. */
  latestTaskRunStatus: TaskRunStatus | null;
};

/** What the Runs list reads of a pipeline run: its own columns and its visits. */
export type PipelineRunSummaryRecord = {
  id: UuidV7;
  workItemId: UuidV7;
  pipelineGraphId: UuidV7;
  pipelineGraphVersionId: UuidV7;
  status: PipelineRunStatus;
  endNodeId: string | null;
  error: PipelineRunSummaryError | null;
  triggeredByUserId: UuidV7 | null;
  startedByAutomationId: UuidV7 | null;
  createdAt: Date;
  updatedAt: Date;
  /** Oldest first (`createdAt`, then `id`), as the run history orders them. */
  visits: PipelineRunSummaryVisit[];
};

/**
 * Reads pipeline runs for the Runs list without their visits' JSON
 * documents, lanes or full Task runs: only the columns the list's status,
 * status line and outcome derive from.
 */
export type PipelineRunSummaryReader = {
  /** The runs that exist, by id. */
  loadMany(
    pipelineRunIds: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<Map<UuidV7, PipelineRunSummaryRecord>>;
};
