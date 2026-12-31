import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TaskRunStatus } from "@scarn/core/tasks/task-run/contracts/task-run-terms";
import type {
  PipelineExecutionDisplayStatus,
  PipelineExecutionSort,
} from "../contracts/pipeline-run-contracts";
import type { NodeKind, VisitStatus } from "../domain/engine/types";
import type { EngineError } from "../contracts/pipeline-run-routing";
import type { PipelineRunStatus } from "../contracts/pipeline-run-status";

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
  projectId: UuidV7;
  workItemId: UuidV7 | null;
  pipelineGraphId: UuidV7;
  pipelineGraphVersionId: UuidV7;
  status: PipelineRunStatus;
  /** The run's latest attempt, from 1. */
  attemptNumber: number;
  endNodeId: string | null;
  error: PipelineRunSummaryError | null;
  triggeredByUserId: UuidV7 | null;
  startedByAutomationId: UuidV7 | null;
  cancelledByUserId: UuidV7 | null;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  /** Oldest first (`createdAt`, then `id`), as the run history orders them. */
  visits: PipelineRunSummaryVisit[];
};

/** A run of a `listPage` page: its summary plus its whole stored error. */
export type PipelineRunListRecord = PipelineRunSummaryRecord & {
  storedError: EngineError | null;
};

/** Which of a project's runs a page or count covers. */
export type PipelineRunListFilter = {
  projectId: UuidV7;
  pipelineGraphId?: UuidV7 | undefined;
  workItemId?: UuidV7 | undefined;
  /** The display status: `running` and `queued` split `active` runs by their open steps' Tasks. */
  status?: PipelineExecutionDisplayStatus | undefined;
};

export type PipelineRunListPageQuery = PipelineRunListFilter & {
  /** By `createdAt`, then `id`. */
  sort: PipelineExecutionSort;
  limit: number;
  offset: number;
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
  /**
   * One page of the runs `query` matches, in its order, and how many match.
   * Runs whose stored error is unreadable are left out of both.
   */
  listPage(
    query: PipelineRunListPageQuery,
    dbExecutor?: DbExecutor,
  ): Promise<{ records: PipelineRunListRecord[]; total: number }>;
  /** How many runs `filter` matches, as `listPage` counts them. */
  count(
    filter: PipelineRunListFilter,
    dbExecutor?: DbExecutor,
  ): Promise<number>;
  /**
   * The run's project and a digest of everything its detail contract reads
   * except its immutable pinned document, with Task runs at their effective
   * status at the reader's clock (so a lapsed lease changes it, a heartbeat
   * doesn't); null when the run doesn't exist.
   */
  loadVersion(
    pipelineRunId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<PipelineRunVersion | null>;
};

export type PipelineRunVersion = { projectId: UuidV7; digest: string };
