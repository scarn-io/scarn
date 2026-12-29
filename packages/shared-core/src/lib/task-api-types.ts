import type { ResponseItemOf, ResponseOf } from "./api-responses";

/**
 * The Task and Task run response bodies the `tasks` / `task-runs` commands
 * read, taken from the generated `ScarnClient` (see `./api-responses.ts`).
 */

/** Any JSON value, as the API returns a Task's input, result and error. */
export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** `GET /projects/{id}/tasks`. */
export type TaskSummaryPage = ResponseOf<"tasks", "listProjectTasks">;

/** One row of `GET /projects/{id}/tasks`. */
export type TaskSummary = TaskSummaryPage["tasks"][number];

export type TaskKind = TaskSummary["kind"];

/** Where a Task's instructions came from. */
export type TaskSource = TaskSummary["source"];

export type TaskWorkItemRef = NonNullable<TaskSummary["workItem"]>;

/** Who started a Task: a person, an automation, a schedule rule, an
 * integration, or the system. */
export type TaskStartedBy = TaskSummary["startedBy"];

/** `GET /tasks/{id}`. */
export type TaskDetail = ResponseOf<"tasks", "getTask">;

/** One entry of `GET /tasks/{id}/grant-requests`: an agent asking for more
 * access. `approved` is null until decided; `[]` is a deny. */
export type TaskGrantRequest = ResponseItemOf<"tasks", "listTaskGrantRequests">;

export type TaskGrantRequestStatus = TaskGrantRequest["status"];

/** A grant a Task holds or an agent asks for. */
export type TaskGrant = TaskGrantRequest["requested"][number];

/** `GET /task-runs/{id}`. */
export type TaskRunDetail = ResponseOf<"taskRuns", "getTaskRun">;

export type TaskRunStatus = TaskRunDetail["status"];

/**
 * One entry of `GET /tasks/{id}/runs`: the run's own fields, without its
 * Task's instructions or its result and error. The list holds a Task's
 * latest runs, oldest first.
 */
export type TaskRunSummary = ResponseItemOf<"tasks", "getTaskRuns">;

/** One entry of `GET /task-runs/{id}/artifacts`. */
export type TaskRunArtifact = ResponseItemOf<"taskRuns", "listTaskArtifacts">;

/** One entry of `GET /task-runs/{id}/artifact-failures`: an artifact the
 * worker could not upload. */
export type TaskRunArtifactFailure = ResponseItemOf<
  "taskRuns",
  "listTaskArtifactFailures"
>;

export const TASK_STATUSES = [
  "waiting_for_concurrency_slot",
  "waiting_for_work",
  "waiting_for_turn",
  "queued",
  "running",
  "waiting_for_person",
  "succeeded",
  "failed",
  "cancelled",
] as const satisfies readonly TaskSummary["status"][];

export const TASK_KINDS = [
  "agent",
  "code",
  "mcp_tool",
] as const satisfies readonly TaskKind[];

const listsEveryValue: [
  Exclude<TaskSummary["status"], (typeof TASK_STATUSES)[number]>,
  Exclude<TaskKind, (typeof TASK_KINDS)[number]>,
] extends [never, never]
  ? true
  : false = true;
void listsEveryValue;
