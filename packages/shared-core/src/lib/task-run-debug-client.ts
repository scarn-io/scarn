import type { ArtifactDownloadUrl } from "./api-types";
import type { ApiResult } from "./api-result";
import type {
  TaskRunArtifact,
  TaskRunArtifactFailure,
  TaskRunDetail,
  TaskRunSummary,
} from "./task-api-types";
import type { TaskLogsClient } from "../load-task-log-lines";

/**
 * The slice of the generated `ScarnClient` that `scarn logs` and `scarn
 * artifacts` call. A real client
 * satisfies it structurally, since its responses are the generated ones.
 */
export type TaskRunDebugClient = {
  tasks: {
    getTaskRuns: (options: {
      path: { taskId: string };
    }) => Promise<ApiResult<TaskRunSummary[]>>;
  };
  taskRuns: TaskLogsClient["taskRuns"] & {
    getTaskRun: (options: {
      path: { taskRunId: string };
    }) => Promise<ApiResult<TaskRunDetail>>;
    listTaskArtifacts: (options: {
      path: { taskRunId: string };
    }) => Promise<ApiResult<TaskRunArtifact[]>>;
    listTaskArtifactFailures: (options: {
      path: { taskRunId: string };
    }) => Promise<ApiResult<TaskRunArtifactFailure[]>>;
    getArtifactDownloadUrl: (options: {
      path: { taskRunId: string; artifactId: string };
    }) => Promise<ApiResult<ArtifactDownloadUrl>>;
  };
};
