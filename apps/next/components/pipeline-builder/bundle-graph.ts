/**
 * The graphs the builder draws for a bundle (a starter or a session's
 * draft): its pipeline validated against the bundle's own steps (warnings such as an ungated
 * side effect included, attached to the node they name), and its automation
 * as a round.
 */
import {
  buildAutomationRound,
  stepSummariesFromCatalog,
  translateDocumentToGraph,
  type AutomationRoundModel,
  type StudioEdge,
  type StudioIssue,
  type StudioNode,
  type StudioStepCatalog,
} from "@scarn/pipeline-studio-ui";
import {
  stepHasSideEffects,
  type PipelineDocument,
  type StepSummaryBody,
} from "@scarn/sdk/contracts/pipeline-document";
import { validatePipeline } from "@scarn/shared-core/pipelines";
import type { Grant } from "@scarn/sdk/definitions/steps";
import type { BuilderBundle } from "./rename-bundle-key";

export type BundlePipelineGraph =
  | {
      status: "ready";
      document: PipelineDocument;
      nodes: StudioNode[];
      edges: StudioEdge[];
      issues: StudioIssue[];
    }
  | { status: "error"; message: string };

export type BundleAutomationGraph =
  | { status: "ready"; model: AutomationRoundModel }
  | { status: "error"; message: string };

/**
 * A bundle's steps can't hold an environment or MCP servers yet, so each
 * one's summary is the repo default with no connectors.
 */
function bundleStepSummary(stepKey: string): StepSummaryBody {
  return {
    stepKey,
    environment: { kind: "inline", runtime: null },
    connectors: [],
  };
}

function bundleStepCatalog(bundle: BuilderBundle): StudioStepCatalog {
  return Object.fromEntries(
    bundle.steps.map((step) => [
      step.key,
      {
        inputSchema: step.inputSchemaJson,
        resultSchema: step.resultSchemaJson,
        errors: step.errors,
        sideEffects: stepHasSideEffects(step),
        summary: bundleStepSummary(step.key),
      },
    ]),
  );
}

// eslint-disable-next-line local/no-unknown-parameter-type -- a caught error
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function buildBundlePipelineGraph(
  bundle: BuilderBundle,
): BundlePipelineGraph {
  const catalog = bundleStepCatalog(bundle);
  const result = validatePipeline(bundle.pipeline, catalog);
  const { document } = result;
  if (!document) {
    return {
      status: "error",
      message: result.errors[0]?.message ?? "The pipeline doesn't parse",
    };
  }
  const issues: StudioIssue[] = [
    ...result.errors.map((error) => ({
      ...error,
      severity: "error" as const,
    })),
    ...result.warnings.map((warning) => ({
      ...warning,
      severity: "warning" as const,
    })),
  ].map((issue) => ({ ...issue, pipelineKey: document.key }));
  try {
    const { nodes, edges } = translateDocumentToGraph(
      document,
      issues,
      catalog,
      { stepSummaries: stepSummariesFromCatalog(document, catalog) },
    );
    return { status: "ready", document, nodes, edges, issues };
  } catch (error) {
    return { status: "error", message: errorMessage(error) };
  }
}

/** `name` titles the pipeline when its document has no `title`. */
export function buildBundleAutomationGraph(
  bundle: BuilderBundle,
  name: string,
): BundleAutomationGraph | null {
  const { automation } = bundle;
  if (automation === null) return null;
  const pipelineKey =
    typeof bundle.pipeline["key"] === "string" ? bundle.pipeline["key"] : "";
  const pipelineTitle =
    typeof bundle.pipeline["title"] === "string"
      ? bundle.pipeline["title"]
      : name;
  const automationKey =
    typeof automation["key"] === "string" ? automation["key"] : pipelineKey;
  try {
    return {
      status: "ready",
      model: buildAutomationRound(
        { key: automationKey, document: automation },
        new Map(bundle.steps.map((step) => [step.key, step.grants as Grant[]])),
        new Map([[pipelineKey, pipelineTitle]]),
        {
          stepSummaries: new Map(
            bundle.steps.map((step) => [step.key, bundleStepSummary(step.key)]),
          ),
        },
      ),
    };
  } catch (error) {
    return { status: "error", message: errorMessage(error) };
  }
}
