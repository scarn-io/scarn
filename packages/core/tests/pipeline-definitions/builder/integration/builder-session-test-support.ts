/** Bundles the builder-session suites draft: agent steps and a step, pipeline and automation, all new. */
import type { AnyJsonObject } from "@/common/contracts/json";
import type { BuilderStepDefinitionContract } from "@/pipeline-definitions/builder/contracts/builder-bundle-contracts";
import { startOnLabel } from "tests/pipeline-definitions/automation/integration/automation-test-support";
import { singleStepPipelineDocument } from "../../pipeline-test-support";

export type Base = number | null;
export type BundleStep = BuilderStepDefinitionContract & { base: Base };
export type Bundle = {
  steps: BundleStep[];
  pipeline?: { base: Base; document: AnyJsonObject } | null;
  automation?: { base: Base; document: AnyJsonObject } | null;
};

export const agentStep = (
  key: string,
  base: Base = null,
  prompt = "Return a result payload.",
): BundleStep => ({
  key,
  name: "Builder step",
  description: "Step saved by a builder bundle",
  prompt,
  version: 1,
  kind: "user_defined",
  inputSchemaJson: { type: "object" },
  resultSchemaJson: { type: "object" },
  errors: [],
  retry: [],
  grants: [],
  maxTurns: null,
  grantRequests: false,
  status: "active",
  base,
});

export const required = <T>(value: T | null | undefined): T => {
  if (value === null || value === undefined) {
    throw new Error("Expected a value");
  }
  return value;
};

export const shortKey = (name: string) => `${name}_${crypto.randomUUID().slice(0, 8)}`;

/** One step, a single-step pipeline over it and an automation starting it on a label, all new. */
export const newBundle = () => {
  const stepKey = shortKey("step");
  const pipelineKey = shortKey("pipeline");
  const automationKey = shortKey("start");
  return {
    stepKey,
    pipelineKey,
    automationKey,
    bundle: {
      steps: [agentStep(stepKey)],
      pipeline: {
        base: null,
        document: singleStepPipelineDocument(
          pipelineKey,
          stepKey,
        ) as unknown as AnyJsonObject,
      },
      automation: {
        base: null,
        document: startOnLabel(
          automationKey,
          "bug",
          pipelineKey,
        ) as unknown as AnyJsonObject,
      },
    } satisfies Bundle,
  };
};
