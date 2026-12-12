import type { JsonSchema } from "@scarn/sdk/contracts/pipeline-document";
import { validateAutomation } from "@scarn/shared-core/automations";
import {
  validatePipeline,
  type ValidationError,
} from "@scarn/shared-core/pipelines";
import { starterStepCatalog, type Starter } from "../domain/starter";

export type StarterValidation = {
  pipeline: ValidationError[];
  automation: ValidationError[];
};

/**
 * Validates a starter on its own: the pipeline against the starter's steps,
 * and the automation against those steps, the starter's pipeline as if
 * active, and the automation itself.
 */
export const validateStarter = (starter: Starter): StarterValidation => {
  const steps = starterStepCatalog(starter);
  const pipeline = validatePipeline(starter.pipeline, steps);
  if (starter.automation === null) {
    return { pipeline: pipeline.errors, automation: [] };
  }
  const automation = validateAutomation(starter.automation, {
    steps,
    pipelines: new Map<string, JsonSchema | undefined>([
      [starter.pipeline.key, starter.pipeline.inputSchema],
    ]),
    automations: new Map([[starter.automation.key, starter.automation.scope]]),
  });
  return { pipeline: pipeline.errors, automation: automation.errors };
};
