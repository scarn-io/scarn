import type {
  RunDisplayStatus,
  RunDetail,
  RunListPage,
  PipelineDefinitionSummary,
  VisitThread,
} from "./run-api-types";
import type { ApiResult } from "./api-result";

/**
 * The slice of the generated `ScarnClient` that `runs list`,
 * `runs get` and `runs thread` call. A real client satisfies it structurally, since its
 * responses are the generated ones.
 */
export type RunReadClient = {
  pipelineExecutions: {
    listPipelineExecutions: (options: {
      query: {
        projectId: string;
        pipelineId?: string;
        workItemId?: string;
        status?: RunDisplayStatus;
        sort?: "newest" | "oldest";
        page?: number;
        pageSize?: number;
      };
    }) => Promise<ApiResult<RunListPage>>;
    getPipelineExecution: (options: {
      path: { pipelineExecutionId: string };
    }) => Promise<ApiResult<RunDetail>>;
    getVisitThread: (options: {
      path: { pipelineExecutionId: string; visitId: string };
    }) => Promise<ApiResult<VisitThread>>;
  };
  pipelineDefinitions: {
    listPipelineDefinitions: (options: {
      path: { projectId: string };
      query: { includeArchived?: boolean };
    }) => Promise<ApiResult<PipelineDefinitionSummary[]>>;
  };
};
