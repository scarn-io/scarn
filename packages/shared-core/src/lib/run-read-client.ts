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
 * `runs get` and `runs thread` call. A real client matches it at runtime but not
 * structurally (the generated nullable fields are `unknown`; see
 * `./api-result.ts`), so the CLI narrows it through
 * `clientView` in `apps/cli/src/lib/api-client-views.ts`.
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
