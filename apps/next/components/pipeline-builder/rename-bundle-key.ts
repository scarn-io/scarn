/**
 * Renaming one part of a builder bundle (a step, the pipeline or the
 * automation) and every reference to it, so a key that clashes with an
 * existing one can be saved under a new name.
 */
import type {
  AnyJsonObject,
  AnyJsonValue,
} from "@scarn/core/common/contracts/json";
import type { BuilderStepDefinitionContract } from "@scarn/core/pipeline-definitions/builder/contracts/builder-bundle-contracts";

export type BundlePartKind = "step" | "pipeline" | "automation";

export type BuilderBundle = {
  steps: BuilderStepDefinitionContract[];
  pipeline: AnyJsonObject;
  automation: AnyJsonObject | null;
};

const BUNDLE_PART_KINDS: readonly string[] = ["step", "pipeline", "automation"];

export function isBundlePartKind(value: string): value is BundlePartKind {
  return BUNDLE_PART_KINDS.includes(value);
}

function isObject(value: AnyJsonValue | undefined): value is AnyJsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function objects(value: AnyJsonValue | undefined): AnyJsonObject[] {
  return Array.isArray(value) ? value.filter(isObject) : [];
}

/** Every route-shaped object of a pipeline document: `start`, each node's routes, otherwise and catches. */
function pipelineRoutes(pipeline: AnyJsonObject): AnyJsonObject[] {
  const nodes = isObject(pipeline["nodes"])
    ? Object.values(pipeline["nodes"]).filter(isObject)
    : [];
  return [
    ...(isObject(pipeline["start"]) ? [pipeline["start"]] : []),
    ...nodes.flatMap((node) => {
      const next = isObject(node["next"]) ? node["next"] : {};
      return [
        ...objects(next["routes"]),
        ...(isObject(next["otherwise"]) ? [next["otherwise"]] : []),
        ...objects(node["catch"]),
      ];
    }),
  ];
}

/** Every target of an automation document's rules: routes and otherwise. */
function automationTargets(automation: AnyJsonObject): AnyJsonObject[] {
  return objects(automation["rules"]).flatMap((rule) => {
    const next = isObject(rule["next"]) ? rule["next"] : {};
    return [
      ...objects(next["routes"]),
      ...(isObject(next["otherwise"]) ? [next["otherwise"]] : []),
    ];
  });
}

function pipelineNodes(pipeline: AnyJsonObject): AnyJsonObject[] {
  return isObject(pipeline["nodes"])
    ? Object.values(pipeline["nodes"]).filter(isObject)
    : [];
}

/**
 * `bundle` with the `kind` part keyed `from` renamed to `to`: a step's
 * pipeline nodes and automation targets follow it, as do the pipeline's
 * automation targets and sub-pipeline routes, and the automation's attach
 * targets. The input is left as it was.
 */
export function renameBundleKey(
  bundle: BuilderBundle,
  kind: BundlePartKind,
  from: string,
  to: string,
): BuilderBundle {
  const steps = structuredClone(bundle.steps);
  const pipeline = structuredClone(bundle.pipeline);
  const automation =
    bundle.automation === null ? null : structuredClone(bundle.automation);
  const targets = automation === null ? [] : automationTargets(automation);

  if (kind === "step") {
    for (const step of steps) if (step.key === from) step.key = to;
    for (const node of pipelineNodes(pipeline)) {
      if (node["kind"] === "step" && node["step"] === from) node["step"] = to;
    }
    for (const target of targets) {
      if (target["kind"] === "step" && target["to"] === from) target["to"] = to;
    }
  }

  if (kind === "pipeline") {
    if (pipeline["key"] === from) pipeline["key"] = to;
    for (const route of pipelineRoutes(pipeline)) {
      if (route["pipeline"] === from) route["pipeline"] = to;
    }
    for (const target of targets) {
      if (target["kind"] === "pipeline" && target["to"] === from) {
        target["to"] = to;
      }
    }
  }

  if (kind === "automation" && automation !== null) {
    if (automation["key"] === from) automation["key"] = to;
    for (const target of targets) {
      if (target["kind"] === "attach" && target["automation"] === from) {
        target["automation"] = to;
      }
    }
  }

  return { steps, pipeline, automation };
}
