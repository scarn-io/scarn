import type { ApiResult } from "./api-result";
import type {
  PipelineDefinitionWithVersion,
  PipelineVersion,
  StepDefinitionSummary,
} from "./pipeline-api-types";

/**
 * The slice of the generated `ScarnClient` that `pipelines show` calls. A real client
 * satisfies it structurally, since its responses are the generated ones.
 */
export type PipelineReadClient = {
  pipelineDefinitions: {
    listPipelineDefinitions: (options: {
      path: { projectId: string };
      query: { includeArchived?: boolean };
    }) => Promise<ApiResult<PipelineDefinitionWithVersion[]>>;
    getPipelineDefinitionVersion: (options: {
      path: { pipelineDefinitionId: string; version: number };
    }) => Promise<ApiResult<PipelineVersion>>;
  };
  stepDefinitions: {
    getStepDefinition: (options: {
      path: { stepDefinitionId: string };
    }) => Promise<ApiResult<StepDefinitionSummary>>;
  };
};
