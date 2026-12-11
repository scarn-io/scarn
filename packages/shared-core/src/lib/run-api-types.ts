import type { VisitRouting } from "./route-api-types";

/**
 * Minimal, nullable-correct mirrors of the pipeline-run response bodies
 * the `runs list` / `runs thread` commands read (see
 * `./api-types.ts` for why this package does not import the generated
 * types). Only the fields the formatters use are typed; `--json` prints the
 * whole body as received.
 */

export type RunDisplayStatus =
  "queued" | "running" | "waiting" | "succeeded" | "failed" | "cancelled";

export const RUN_DISPLAY_STATUSES: readonly RunDisplayStatus[] = [
  "queued",
  "running",
  "waiting",
  "succeeded",
  "failed",
  "cancelled",
];

export type RunError = { name: string; message: string };

/** One row of `GET /pipeline-executions`. */
export type RunListItem = {
  id: string;
  /** Null for a run with no work item. */
  workItemId: string | null;
  workItemTitle: string | null;
  pipelineDefinitionId: string;
  status: RunDisplayStatus;
  waitingFor: "decision" | "reply" | null;
  error: RunError | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  openNodeIds: string[];
};

export type RunListPage = {
  items: RunListItem[];
  pagination: { page: number; pageSize: number; total: number };
};

/** One run of a visit's Task. */
export type RunVisitTask = {
  taskId: string;
  attemptNumber: number;
  status: string;
};

/** A question a wait visit asked; `commentId` is null on a run with no work item. */
export type RunVisitQuestion = {
  questionId: string;
  commentId: string | null;
  status: "open" | "answered" | "not_needed";
  body: string;
  answerBody: string | null;
};

/** One visit of `GET /pipeline-executions/{id}`'s `visits`. */
export type RunVisit = {
  id: string;
  nodeId: string;
  nodeKind: "step" | "wait" | "succeed" | "fail";
  status: string;
  /** The conditions checked and routes taken; null until the visit routes. */
  routing: VisitRouting | null;
  tasks: RunVisitTask[];
  questions: RunVisitQuestion[];
  createdAt: string;
  completedAt: string | null;
};

/** `GET /pipeline-executions/{id}`, visits only. */
export type RunWithVisits = {
  id: string;
  /** Null for a run with no work item. */
  workItemId: string | null;
  workItemTitle: string | null;
  pipelineDefinitionId: string;
  /** The published version the run pinned. */
  pipelineDefinitionVersionId: string;
  status: RunDisplayStatus;
  visits: RunVisit[];
};

/** `GET /pipeline-executions/{id}` as `runs get` shows it: the run without its lanes. */
export type RunDetail = RunWithVisits & {
  projectId: string;
  waitingFor: "decision" | "reply" | null;
  endNodeId: string | null;
  error: RunError | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  input: Record<string, unknown>;
  /** The args of the succeed node the run ended at; null otherwise. */
  output: Record<string, unknown> | null;
};

export type VisitThreadMessage = {
  id: string;
  taskId: string;
  authorUserId: string;
  body: string;
  quoteText: string | null;
  createdAt: string;
};

export type VisitThreadRun = {
  taskRunId: string;
  previousTaskRunId: string | null;
  status: string;
  createdAt: string;
  messages: VisitThreadMessage[];
  sessionRestored: boolean | null;
};

/** `GET /pipeline-executions/{id}/visits/{visitId}/thread`. */
export type VisitThread = {
  visitId: string;
  nodeId: string;
  runs: VisitThreadRun[];
};

/** One row of `GET /projects/{id}/pipeline-definitions`. */
export type PipelineDefinitionSummary = {
  id: string;
  key: string;
  name: string;
  archivedAt: string | null;
};
