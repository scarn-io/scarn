import { describeApiError } from "./lib/api-errors";
import type { ApiResult } from "./lib/api-result";
import type {
  TaskDetail,
  TaskGrantRequest,
  TaskKind,
  TaskRunArtifact,
  TaskRunDetail,
  TaskRunSummary,
  TaskSummaryPage,
} from "./lib/task-api-types";
import type { TaskReadClient } from "./lib/task-read-client";
import type { ProjectTaskStatus } from "./lib/work-item-api-types";

/**
 * The reads behind `tasks list`, `tasks view` and `task-runs view`: pure
 * data that `./format-tasks.ts` renders.
 */

/** How far `tasks view` follows `previousTaskId` back. */
export const PREVIOUS_TASK_CHAIN_LIMIT = 10;

/** One optional sub-read: loaded, or the reason it failed. */
export type TaskSection<T> =
  { status: "loaded"; data: T } | { status: "unavailable"; reason: string };

function unwrap<T>(what: string, result: ApiResult<T>): T {
  if (result.error?.status === 404) {
    throw new Error(`${what} not found.`);
  }
  if (result.error !== undefined) {
    throw new Error(
      `Could not load ${what}: ${describeApiError(result.error)}`,
    );
  }
  return result.data;
}

async function section<T>(
  request: () => Promise<ApiResult<T>>,
): Promise<TaskSection<T>> {
  try {
    const result = await request();
    return result.error === undefined
      ? { status: "loaded", data: result.data }
      : { status: "unavailable", reason: describeApiError(result.error) };
  } catch (error) {
    return {
      status: "unavailable",
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

export type GatherTaskListOptions = {
  client: TaskReadClient;
  projectId: string;
  workItemId?: string;
  statuses?: ProjectTaskStatus[];
  kind?: TaskKind;
  limit: number;
};

/** One page of the project's Tasks, newest first. */
export async function gatherTaskList(
  options: GatherTaskListOptions,
): Promise<TaskSummaryPage> {
  const { client, projectId } = options;
  return unwrap(
    "Tasks",
    await client.tasks.listProjectTasks({
      path: { projectId },
      query: {
        status:
          options.statuses === undefined || options.statuses.length === 0
            ? undefined
            : options.statuses,
        kind: options.kind,
        workItemId: options.workItemId,
        limit: options.limit,
      },
    }),
  );
}

export type GatherTaskViewOptions = {
  client: TaskReadClient;
  taskId: string;
};

export type GatheredTaskView = {
  task: TaskDetail;
  /** The Task's runs, oldest first. */
  runs: TaskSection<TaskRunSummary[]>;
  /** The Tasks reached through `previousTaskId`, newest first. */
  previousTasks: TaskDetail[];
  /** Set when the walk back stopped before the first Task. */
  previousTasksCutOff: string | null;
  /** The agent's requests for more access, oldest first. */
  grantRequests: TaskSection<TaskGrantRequest[]>;
};

/**
 * A Task, its runs, its grant requests, and the Tasks before it (through
 * `previousTaskId`). The Task itself must load; the rest is best effort.
 */
export async function gatherTaskView(
  options: GatherTaskViewOptions,
): Promise<GatheredTaskView> {
  const { client, taskId } = options;
  const [taskResult, runs, grantRequests] = await Promise.all([
    client.tasks.getTask({ path: { taskId } }),
    section(() => client.tasks.getTaskRuns({ path: { taskId } })),
    section(() => client.tasks.listTaskGrantRequests({ path: { taskId } })),
  ]);
  const task = unwrap(`Task ${taskId}`, taskResult);

  const previousTasks: TaskDetail[] = [];
  let previousTasksCutOff: string | null = null;
  let nextId = task.previousTaskId;
  while (nextId !== null) {
    if (previousTasks.length >= PREVIOUS_TASK_CHAIN_LIMIT) {
      previousTasksCutOff = `stopped after ${String(PREVIOUS_TASK_CHAIN_LIMIT)} earlier Tasks; next is ${nextId}`;
      break;
    }
    const previousId = nextId;
    const previous = await section(() =>
      client.tasks.getTask({ path: { taskId: previousId } }),
    );
    if (previous.status === "unavailable") {
      previousTasksCutOff = `could not load Task ${previousId}: ${previous.reason}`;
      break;
    }
    previousTasks.push(previous.data);
    nextId = previous.data.previousTaskId;
  }
  return { task, runs, previousTasks, previousTasksCutOff, grantRequests };
}

export type GatherTaskRunViewOptions = {
  client: TaskReadClient;
  taskRunId: string;
};

export type GatheredTaskRunView = {
  run: TaskRunDetail;
  artifacts: TaskSection<TaskRunArtifact[]>;
};

/** A Task run and, best effort, the artifacts it recorded. */
export async function gatherTaskRunView(
  options: GatherTaskRunViewOptions,
): Promise<GatheredTaskRunView> {
  const { client, taskRunId } = options;
  const [runResult, artifacts] = await Promise.all([
    client.taskRuns.getTaskRun({ path: { taskRunId } }),
    section(() => client.taskRuns.listTaskArtifacts({ path: { taskRunId } })),
  ]);
  return { run: unwrap(`Task run ${taskRunId}`, runResult), artifacts };
}
