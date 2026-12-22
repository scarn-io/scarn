import type {
  StepBridgeFilesDeleteRequest,
  StepBridgeFilesListRequest,
  StepBridgeFilesMoveRequest,
  StepBridgeFilesPathRequest,
} from "@scarn/sdk/contracts/step-bridge";
import type { TaskRunWorkItemsApiResponse } from "./process-project-work-types";

type TaskRunClaimRef = { taskRunId: string; claimToken: string };

/**
 * A code step's Files routes, called by its step bridge with the run's claim
 * token. Like {@link TaskRunStoreApi}, each resolves with any HTTP answer and
 * rejects only when the API couldn't be reached. `after` is the API's opaque
 * list cursor.
 */
export type TaskRunFilesApi = {
  listTaskRunFiles(
    input: TaskRunClaimRef &
      Omit<StepBridgeFilesListRequest, "after"> & { after?: string },
  ): Promise<TaskRunWorkItemsApiResponse>;
  getTaskRunFile(
    input: TaskRunClaimRef & StepBridgeFilesPathRequest,
  ): Promise<TaskRunWorkItemsApiResponse>;
  getTaskRunFileDownloadUrl(
    input: TaskRunClaimRef & StepBridgeFilesPathRequest,
  ): Promise<TaskRunWorkItemsApiResponse>;
  createTaskRunFileUpload(
    input: TaskRunClaimRef & {
      path: string;
      sizeBytes: number;
      contentType?: string;
      ifRevision?: number;
    },
  ): Promise<TaskRunWorkItemsApiResponse>;
  recordTaskRunFileUpload(
    input: TaskRunClaimRef & { uploadId: string; sizeBytes: number },
  ): Promise<TaskRunWorkItemsApiResponse>;
  moveTaskRunFiles(
    input: TaskRunClaimRef & StepBridgeFilesMoveRequest,
  ): Promise<TaskRunWorkItemsApiResponse>;
  deleteTaskRunFiles(
    input: TaskRunClaimRef & StepBridgeFilesDeleteRequest,
  ): Promise<TaskRunWorkItemsApiResponse>;
};
