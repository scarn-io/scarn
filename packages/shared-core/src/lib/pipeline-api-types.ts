import type { ResponseItemOf, ResponseOf } from "./api-responses";

/**
 * The pipeline definition response bodies `pipelines show` reads, taken from
 * the generated `ScarnClient` (see `./api-responses.ts`).
 */

/** `GET /pipeline-definitions/{id}/versions/{v}`. */
export type PipelineVersion = ResponseOf<
  "pipelineDefinitions",
  "getPipelineDefinitionVersion"
>;

/** A step key pinned to the step definition version a pipeline version uses. */
export type PinnedStep = PipelineVersion["steps"][number];

/** One row of `GET /projects/{id}/pipeline-definitions`, with its active version. */
export type PipelineDefinitionWithVersion = ResponseItemOf<
  "pipelineDefinitions",
  "listPipelineDefinitions"
>;

/** `GET /step-definitions/{id}`. */
export type StepDefinitionSummary = ResponseOf<
  "stepDefinitions",
  "getStepDefinition"
>;
