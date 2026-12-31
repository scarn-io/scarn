/**
 * Browser fetchers for Tasks: one Task with its runs, starting a Task on a
 * work item, and retrying one.
 */
import type {
  TaskDetailContract,
  TaskSummaryContract,
} from "@scarn/core/tasks/task/contracts/task-summary-contracts";
import type { TaskConcurrencyGroupContract } from "@scarn/core/tasks/task/contracts/task-concurrency-group-contracts";
import type {
  CreatedTaskContract,
  TaskEnvironmentInput,
} from "@scarn/core/tasks/task/contracts/task-contracts";
import type {
  TaskRunSummaryContract,
  RetriedTaskContract,
} from "@scarn/api/frontend-contracts";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { unwrapTreatyResponse } from "@/app/_lib/scarn-treaty";
import { isSettledRun } from "@/components/executions/execution-step-action-guards";

export type TaskSummary = TaskSummaryContract;
export type TaskDetail = TaskDetailContract;
export type TaskStatus = TaskSummary["status"];
export type StartTaskInput = {
  projectId: string;
  workItemId: string;
  environment?: TaskEnvironmentInput;
} & (
  | { stepDefinitionId: string; stepDefinitionVersion: number }
  | { prompt: string; repoWrite: boolean }
);

export async function fetchTask(taskId: string): Promise<TaskDetail> {
  const apiClient = getBrowserScarnApiClient();
  return await unwrapTreatyResponse(
    apiClient.api.tasks({ taskId: parseUuidV7(taskId) }).get(),
  );
}

/** A Task's runs, oldest first. */
export async function fetchTaskRuns(
  taskId: string,
): Promise<TaskRunSummaryContract[]> {
  const apiClient = getBrowserScarnApiClient();
  return await unwrapTreatyResponse(
    apiClient.api.tasks({ taskId: parseUuidV7(taskId) }).runs.get(),
  );
}

/** The concurrency groups a Task is in, with who holds each. */
export async function fetchTaskConcurrencyGroups(
  projectId: string,
  taskId: string,
): Promise<TaskConcurrencyGroupContract[]> {
  return await unwrapTreatyResponse(
    getBrowserScarnApiClient()
      .api.projects({ projectId: parseUuidV7(projectId) })
      .tasks({ taskId: parseUuidV7(taskId) })
      ["concurrency-groups"].get(),
  );
}

export async function startTask(
  input: StartTaskInput,
): Promise<CreatedTaskContract> {
  const apiClient = getBrowserScarnApiClient();
  const base = {
    projectId: parseUuidV7(input.projectId),
    workItemId: parseUuidV7(input.workItemId),
    ...(input.environment ? { environment: input.environment } : {}),
  };
  return await unwrapTreatyResponse(
    apiClient.api.tasks.post(
      "prompt" in input
        ? { ...base, prompt: input.prompt, repoWrite: input.repoWrite }
        : {
            ...base,
            stepDefinitionId: parseUuidV7(input.stepDefinitionId),
            stepDefinitionVersion: input.stepDefinitionVersion,
          },
    ),
  );
}

export async function retryTask(
  taskId: string,
  expectedLatestRunId: string | null,
): Promise<RetriedTaskContract> {
  return await unwrapTreatyResponse(
    getBrowserScarnApiClient()
      .api.tasks({ taskId: parseUuidV7(taskId) })
      .retry.post({
        expectedLatestRunId:
          expectedLatestRunId === null
            ? null
            : parseUuidV7(expectedLatestRunId),
      }),
  );
}

/** Not ended, and not waiting on a person: it will run without anyone acting. */
export const isTaskLive = (status: TaskStatus): boolean =>
  status === "waiting_for_concurrency_slot" ||
  status === "waiting_for_work" ||
  status === "waiting_for_turn" ||
  status === "queued" ||
  status === "running";

/** Whether the pipeline run a step's Task belongs to hasn't settled yet. */
export const isPipelineRunOpen = (
  task: Pick<TaskDetail, "pipelineRunStatus">,
): boolean =>
  task.pipelineRunStatus !== null &&
  !isSettledRun({ runStatus: task.pipelineRunStatus });
