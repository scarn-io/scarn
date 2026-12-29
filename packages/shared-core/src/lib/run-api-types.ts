import type { ResponseItemOf, ResponseOf } from "./api-responses";

/**
 * The pipeline-run response bodies the `runs` commands read, taken from the
 * generated `ScarnClient` (see `./api-responses.ts`).
 */

/** `GET /pipeline-executions`. */
export type RunListPage = ResponseOf<
  "pipelineExecutions",
  "listPipelineExecutions"
>;

/** One row of `GET /pipeline-executions`. */
export type RunListItem = RunListPage["items"][number];

export type RunDisplayStatus = RunListItem["status"];

export const RUN_DISPLAY_STATUSES = [
  "queued",
  "running",
  "waiting",
  "succeeded",
  "failed",
  "cancelled",
] as const satisfies readonly RunDisplayStatus[];

const listsEveryStatus: Exclude<
  RunDisplayStatus,
  (typeof RUN_DISPLAY_STATUSES)[number]
> extends never
  ? true
  : false = true;
void listsEveryStatus;

export type RunError = NonNullable<RunListItem["error"]>;

/** `GET /pipeline-executions/{id}` as `runs get` shows it. */
export type RunDetail = ResponseOf<
  "pipelineExecutions",
  "getPipelineExecution"
>;

/** The run bodies the run actions return: the run with its visits. */
export type RunWithVisits = RunDetail;

/**
 * One visit of a run. The API declares its `routing` as any JSON object;
 * `visitRouting` in `../run-route.ts` reads it as a `VisitRouting`.
 */
export type RunVisit = RunDetail["visits"][number];

/** One run of a visit's Task. */
export type RunVisitTask = RunVisit["tasks"][number];

/** A question a wait visit asked; `commentId` is null on a run with no work item. */
export type RunVisitQuestion = RunVisit["questions"][number];

/** `GET /pipeline-executions/{id}/visits/{visitId}/thread`. */
export type VisitThread = ResponseOf<"pipelineExecutions", "getVisitThread">;

export type VisitThreadRun = VisitThread["runs"][number];

/** One row of `GET /projects/{id}/pipeline-definitions`. */
export type PipelineDefinitionSummary = ResponseItemOf<
  "pipelineDefinitions",
  "listPipelineDefinitions"
>;
