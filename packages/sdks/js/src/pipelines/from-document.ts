/**
 * `pipelineFromDocument`: a pipeline given as its compiled JSON document
 * rather than as `definePipeline` code. Build and push treat the result like a
 * `definePipeline` result and compile the document as-is. Rendered custom
 * setups use it, since there is no compiler from a document back to
 * `definePipeline` code.
 */
import { TAG } from "../brands";
import type { PipelineDocument } from "../contracts/pipeline-document";
import {
  stepHasSideEffects,
  type StepContract,
} from "../contracts/pipeline-document/step-contract";
import type { StepDefinitionSpec } from "../steps/define-step";
import { isStepDefinitionSpec } from "../push/code-step-lookup";
import { pipelineCall, pipelineOn } from "../automations/targets";
import { AuthoringError } from "./errors";
import type { PipelineDefinition } from "./define-pipeline";
import { captureSite } from "./source";

export type PipelineFromDocumentOptions = {
  /**
   * The step handles the document's local steps come from. They give the
   * build their contracts and push publishes them with the pipeline.
   */
  readonly steps?: readonly object[];
};

function contractOf(spec: StepDefinitionSpec): StepContract {
  const conversation =
    spec.kind === "user_defined" && spec.resultSchemaJson === null;
  return {
    inputSchema: spec.inputSchemaJson ?? true,
    resultSchema: conversation ? null : (spec.resultSchemaJson ?? true),
    errors: [...(spec.errors ?? [])],
    sideEffects: stepHasSideEffects(spec),
  };
}

export function pipelineFromDocument(
  document: PipelineDocument,
  options: PipelineFromDocumentOptions = {},
): PipelineDefinition {
  const key = (document as { key?: unknown }).key;
  if (typeof key !== "string") {
    throw new AuthoringError(
      "PIPELINE_KEY_MISSING",
      "pipelineFromDocument: the document has no key",
    );
  }
  const steps = options.steps ?? [];
  const catalog: Record<string, StepContract> = {};
  for (const step of steps) {
    if (!isStepDefinitionSpec(step)) {
      throw new AuthoringError(
        "PIPELINE_STEP_INVALID",
        `pipelineFromDocument "${key}": steps only take step handles`,
      );
    }
    catalog[step.key] = contractOf(step);
  }
  const site = captureSite();
  const definition = Object.assign(pipelineCall(key), {
    [TAG]: "pipeline_document",
    key,
    document: structuredClone(document),
    sourceMap: { "": site ?? { file: "<unknown>", line: 0, column: 0 } },
    steps: catalog,
    warnings: [],
  } as const);
  Object.defineProperties(definition, {
    on: { value: pipelineOn(key, undefined), enumerable: false },
    localSteps: { value: [...steps], enumerable: false },
  });
  return definition as unknown as PipelineDefinition;
}
