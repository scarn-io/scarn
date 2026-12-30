/**
 * The library entry detail page's logic, kept free of React so it's unit
 * tested: the preview graph with its detached steps, the Use dialog's
 * options, and the text shown after a successful Use.
 */
import type { Grant } from "@scarn/sdk/steps";
import { graphBounds } from "../graph/edge-route";
import type { StudioEdge, StudioNode } from "../graph/studio-graph-types";
import {
  DETACHED_NODE_TYPE,
  nodeLayoutSize,
} from "../graph/studio-graph-visuals";
import type {
  TemplateDetail,
  TemplateEntryKind,
  TemplateParameter,
  TemplateStepPreview,
  TemplateStepRepoAccess,
} from "./templates-api";

export const BUILDER_DIR = ".scarn/pipeline-builder";
const DETACHED_NODE_ID_PREFIX = "detached:";
/** Gap between the graph's right edge and the detached-step column. */
const DETACHED_COLUMN_GAP = 80;
const DETACHED_ROW_GAP = 24;

export function detachedNodeId(stepKey: string): string {
  return `${DETACHED_NODE_ID_PREFIX}${stepKey}`;
}

/**
 * The preview graph: `preview.pipeline`'s laid-out nodes and edges, plus one
 * dashed `detached` node, with no edges, for each step the file exports that
 * the graph doesn't run, stacked in a column to the right of everything. For
 * an automation entry there is no graph, so every step is detached.
 */
export function buildTemplateGraph(detail: Pick<TemplateDetail, "preview">): {
  nodes: StudioNode[];
  edges: StudioEdge[];
} {
  const baseNodes = detail.preview.pipeline?.nodes ?? [];
  const baseEdges = detail.preview.pipeline?.edges ?? [];
  const inGraph = new Set(
    baseNodes.flatMap((node) =>
      node.data.kind === "step" && node.data.stepKey !== undefined
        ? [node.data.stepKey]
        : [],
    ),
  );
  const detachedSteps = detail.preview.steps.filter(
    (step) => !inGraph.has(step.key),
  );
  if (detachedSteps.length === 0) {
    return { nodes: baseNodes, edges: baseEdges };
  }

  const bounds = graphBounds(baseNodes, baseEdges);
  const columnX = bounds ? bounds.x + bounds.width + DETACHED_COLUMN_GAP : 0;
  let y = bounds?.y ?? 0;
  const nodes = detachedSteps.map((step): StudioNode => {
    const data: StudioNode["data"] = {
      label: step.name,
      kind: "detached",
      stepKey: step.key,
      issues: [],
      shape: { kind: "none" },
    };
    const node: StudioNode = {
      id: detachedNodeId(step.key),
      type: DETACHED_NODE_TYPE,
      position: { x: columnX, y },
      data,
    };
    y += nodeLayoutSize(data).height + DETACHED_ROW_GAP;
    return node;
  });
  return { nodes: [...baseNodes, ...nodes], edges: baseEdges };
}

/** The entry step a preview graph node shows, detached or not. */
export function findTemplateStep(
  steps: readonly TemplateStepPreview[],
  node: Pick<StudioNode, "data">,
): TemplateStepPreview | null {
  const { stepKey } = node.data;
  if (stepKey === undefined) return null;
  return steps.find((step) => step.key === stepKey) ?? null;
}

/** The note over a detached step's detail panel. */
export function detachedStepNotice(kind: TemplateEntryKind): string {
  return kind === "automation"
    ? "Started by the automation's rules, not by a pipeline graph."
    : "Not part of the pipeline graph; an agent starts it by key.";
}

/** The base key and builder file a Use with no base key picked writes right now. */
export function useTarget(detail: Pick<TemplateDetail, "conflicts">): {
  entryKey: string;
  file: string;
  renamed: boolean;
} {
  const { nextBaseKey, baseKeyTaken, takenStepKeys } = detail.conflicts;
  return {
    entryKey: nextBaseKey,
    file: builderFile(nextBaseKey),
    renamed: baseKeyTaken || takenStepKeys.length > 0,
  };
}

export function builderFile(baseKey: string): string {
  return `${BUILDER_DIR}/${baseKey}.ts`;
}

/** Same as `LIBRARY_KEY_PATTERN` in `@scarn/sdk/library`. */
const BASE_KEY_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

/** Why a typed base key can't be used, or null when it's blank or fine. */
export function baseKeyError(baseKey: string): string | null {
  const trimmed = baseKey.trim();
  if (trimmed === "" || BASE_KEY_PATTERN.test(trimmed)) return null;
  return "Use lowercase letters, digits and '-', starting with a letter or digit.";
}

/** The dialog's starting values: blank, so each field shows its placeholder. */
export function initialParameterValues(
  parameters: readonly Pick<TemplateParameter, "key">[],
): Record<string, string> {
  return Object.fromEntries(parameters.map((param) => [param.key, ""]));
}

/** Required parameters the user hasn't filled in yet, by key. */
export function missingRequiredParameters(
  parameters: readonly Pick<TemplateParameter, "key" | "required">[],
  values: Readonly<Record<string, string>>,
): string[] {
  return parameters
    .filter((param) => param.required && !values[param.key]?.trim())
    .map((param) => param.key);
}

/**
 * The options to POST: blank fields are left out so the entry keeps its own
 * defaults, and `json` fields are parsed. Fails naming the first field that
 * isn't valid JSON.
 */
export function optionsToSubmit(
  parameters: readonly Pick<TemplateParameter, "key" | "label" | "type">[],
  values: Readonly<Record<string, string>>,
):
  | { ok: true; options: Record<string, unknown> }
  | { ok: false; error: string } {
  const options: Record<string, unknown> = {};
  for (const param of parameters) {
    const value = values[param.key] ?? "";
    if (value.trim() === "") continue;
    if (param.type !== "json") {
      options[param.key] = value;
      continue;
    }
    try {
      options[param.key] = JSON.parse(value) as unknown;
    } catch {
      return { ok: false, error: `${param.label} must be valid JSON.` };
    }
  }
  return { ok: true, options };
}

export type UseSuccessMessage = {
  path: string;
  entryKey: string;
  pushCommand: string;
  importSnippet: string;
  routeSnippet: string;
  automationFile: string;
};

/** `wayfinder-2` → `wayfinder2`: the default import's name for a key. */
function importNameOf(key: string): string {
  const name = key
    .split(/[^A-Za-z0-9]+/u)
    .filter((part) => part !== "")
    .map((part, index) =>
      index === 0 ? part : `${part[0]?.toUpperCase() ?? ""}${part.slice(1)}`,
    )
    .join("");
  return /^[A-Za-z_$]/u.test(name) ? name : `_${name}`;
}

/**
 * The toast after a Use: where the file went, and the two next steps. The
 * studio never edits `default.ts`; it only shows the route to add: `to: x`
 * for a pipeline, `to: attach(x)` for a work-item automation.
 */
export function useSuccessMessage(result: {
  file: string;
  entry: { kind: TemplateEntryKind; key: string };
}): UseSuccessMessage {
  const name = importNameOf(result.entry.key);
  const target = result.entry.kind === "automation" ? `attach(${name})` : name;
  return {
    path: `${BUILDER_DIR}/${result.file}`,
    entryKey: result.entry.key,
    pushCommand: "scarn pipelines push",
    importSnippet: `import ${name} from "./${result.file.replace(/\.ts$/u, "")}";`,
    routeSnippet: `{ when: (r) => …, to: ${target} }`,
    automationFile: "default.ts",
  };
}

/** The repository policy, including the shared read-write default. */
export function formatRepoAccess(repo: TemplateStepRepoAccess | null): string {
  switch (repo?.mode) {
    case undefined:
      return "Read and write (default)";
    case "readOnly":
      return "Read-only";
    case "readWrite":
      return "Read and write";
    case "commit":
      return "Read-only, one commit";
  }
}

/**
 * Where the step starts and commits, e.g. "Base release/{{input.version}};
 * commits to a new branch". A set base beats the previous step's branch; an
 * omitted setting shows its default.
 */
export function formatRepoBranches(
  repo: TemplateStepRepoAccess | null,
): string {
  if (repo?.mode === "commit") return `Commit ${repo.sha}`;
  const base = repo?.baseBranch
    ? `Base ${repo.baseBranch}`
    : "Base: previous step's branch, else project or remote default";
  if (repo?.mode === "readOnly") return base;
  const work =
    repo?.workBranch?.kind === "base"
      ? "commits onto the branch it started from"
      : "commits to a new branch";
  return `${base}; ${work}`;
}

/**
 * A step's grants on one line, e.g. "read self; create children:
 * wayfinder:research, wayfinder:task; close self", or "None".
 */
export function describeGrants(grants: readonly Grant[]): string {
  if (grants.length === 0) return "None";
  return grants
    .map((grant) => {
      if (grant.resource === "store") {
        return `${grant.action} store ${grant.namespace}`;
      }
      if (grant.resource === "files") {
        return `${grant.action} files ${grant.path}${grant.action === "write" && grant.overwrite === true ? " (overwrite)" : ""}`;
      }
      const prefix =
        "keyPrefix" in grant && grant.keyPrefix
          ? ` (keys ${grant.keyPrefix}*)`
          : "";
      const head = `${grant.action} ${grant.scope}${prefix}`;
      return "labels" in grant && grant.labels
        ? `${head}: ${grant.labels.join(", ")}`
        : head;
    })
    .join("; ");
}

/** The selected runtime, keeping repository default distinct from explicit devcontainer. */
export function formatRuntime(
  environment: TemplateStepPreview["environment"],
): string {
  if (environment?.kind === "named")
    return `Named environment (${environment.name})`;
  const runtime = environment?.runtime;
  if (runtime?.kind === "host") return "Host";
  if (runtime === undefined) return "Repository default";
  if (runtime.kind === "devcontainer") {
    return runtime.config ? `Devcontainer (${runtime.config})` : "Devcontainer";
  }
  if (runtime.kind === "image") return `Image: ${runtime.ref}`;
  return `Managed container (${runtime.id})`;
}
