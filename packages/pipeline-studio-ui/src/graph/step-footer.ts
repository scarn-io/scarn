import type {
  PipelineDocument,
  PipelineNode,
  StepSummary,
  StepSummaryConnector,
  StepSummaryBody,
  StepSummaryEnvironment,
  NodeEnvironment,
  StepSummaryOverride,
  StepSummaryRuntime,
  StepSummaryStepEnvironment,
} from "@scarn/sdk/contracts/pipeline-document";
import { connectorLabel, connectorMark } from "./connector-marks";
import type { CardFooter, CardFooterItem } from "./graph-decoration";
import type { StudioStepCatalog } from "./studio-graph-types";

/** How a footer turns a connector into a mark and a tooltip. */
export type ConnectorLookup = {
  mark: (
    id: string | null,
    server: string,
  ) => NonNullable<CardFooterItem["icon"]>;
  label: (id: string | null, server: string) => string;
};

/** The catalog's brand marks and labels (`connector-marks.ts`). */
export const CATALOG_CONNECTOR_LOOKUP: ConnectorLookup = {
  mark: connectorMark,
  label: connectorLabel,
};

/** The most marks a footer shows; past it, one slot becomes "+N". */
export const MAX_FOOTER_MARKS = 4;

/**
 * The step summaries a catalog carries, one per step node of `document`
 * whose step has a `summary`, keyed by the node's id. A node that chooses
 * its environment (ADR 0039) runs there, unresolved like the catalog's
 * named environments. Pass the result as `stepSummaries` to turn card
 * footers on.
 */
export function stepSummariesFromCatalog(
  document: PipelineDocument,
  catalog: StudioStepCatalog,
): StepSummary[] {
  return Object.entries(document.nodes).flatMap(([nodeId, node]) => {
    if (node.kind !== "step") return [];
    const summary = catalog[node.step]?.summary;
    if (summary === undefined) return [];
    return [{ nodeId, ...withNodeEnvironment(summary, node.environment) }];
  });
}

function withNodeEnvironment(
  summary: StepSummaryBody,
  chosen: NodeEnvironment | undefined,
): Omit<StepSummary, "nodeId"> {
  const stepEnvironment = summary.environment;
  if (chosen === undefined || stepEnvironment.kind === "worker") {
    return { ...summary, override: null };
  }
  return {
    ...summary,
    environment: { kind: "named", name: chosen.name, runtime: null },
    override: {
      stepEnvironment: catalogStepEnvironment(stepEnvironment),
      inputs: { ...chosen.inputs },
    },
  };
}

/**
 * What the step says, from its catalog summary. A summary can't tell the
 * repo default from an inline environment that sets no runtime (both are
 * the repo's devcontainer), so that case reads as the repo default.
 */
function catalogStepEnvironment(
  environment: Exclude<StepSummaryEnvironment, { kind: "worker" }>,
): StepSummaryStepEnvironment {
  if (environment.kind === "named") {
    return { kind: "named", name: environment.name };
  }
  return environment.runtime === null
    ? { kind: "default" }
    : { kind: "inline", runtime: environment.runtime };
}

/**
 * Looks up each document node's footer from the host's step summaries
 * (matched by `nodeId`, the node's key in `document.nodes`): a step with a
 * summary gets `footerFromStepSummary`, a step without one an empty footer
 * that reserves the row while summaries load. Every other node (waits of
 * any kind, start, end, merge) has no footer.
 */
export function nodeFooterLookup(
  summaries: readonly StepSummary[],
  marks: ConnectorLookup = CATALOG_CONNECTOR_LOOKUP,
): (nodeId: string, node: PipelineNode) => CardFooter | null {
  const byNode = new Map(summaries.map((summary) => [summary.nodeId, summary]));
  return (nodeId, node) => {
    if (node.kind !== "step") return null;
    const summary = byNode.get(nodeId);
    return summary === undefined
      ? { lead: null, items: [] }
      : footerFromStepSummary(summary, marks);
  };
}

/**
 * A step card's footer: where the step runs on the left, one mark per
 * connector on the right. More than `MAX_FOOTER_MARKS` connectors show one
 * fewer marks and a "+N" whose tooltip names the rest. An MCP tool step
 * always runs on the worker, which isn't an environment anyone chooses, so
 * it has no lead.
 */
export function footerFromStepSummary(
  summary: Pick<StepSummary, "environment" | "connectors"> & {
    override?: StepSummaryOverride | null;
  },
  marks: ConnectorLookup = CATALOG_CONNECTOR_LOOKUP,
): CardFooter {
  const items = connectorItems(summary.connectors, marks);
  if (summary.environment.kind === "worker") return { lead: null, items };
  const lead = environmentLead(summary.environment);
  const override = summary.override ?? null;
  return {
    lead: override === null ? lead : overriddenLead(lead, override),
    items,
  };
}

/**
 * The lead of a node whose pipeline chose the environment: marked, and its
 * tooltip says so, names what the step says, lists the bound inputs and
 * keeps the runtime.
 */
function overriddenLead(
  lead: CardFooterItem,
  override: StepSummaryOverride,
): CardFooterItem {
  const stepSays = describeStepEnvironment(override.stepEnvironment);
  const inputs = Object.entries(override.inputs)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}: ${value}`);
  return {
    ...lead,
    marked: true,
    label: [
      `${lead.text ?? ""}, chosen by this pipeline; the step says ${stepSays}`,
      ...(inputs.length === 0 ? [] : [`Inputs: ${inputs.join(", ")}`]),
      lead.label,
    ].join(". "),
  };
}

function describeStepEnvironment(
  environment: StepSummaryStepEnvironment,
): string {
  switch (environment.kind) {
    case "named":
      return environment.name;
    case "default":
      return "the repo default";
    case "inline":
      return `an inline ${describeInlineRuntime(environment.runtime)}`;
  }
}

function describeInlineRuntime(runtime: StepSummaryRuntime | null): string {
  switch (runtime?.kind) {
    case undefined:
      return "devcontainer";
    case "devcontainer":
      return runtime.config === undefined
        ? "devcontainer"
        : `devcontainer ${runtime.config}`;
    case "host":
      return "host";
    case "image":
      return `image ${runtime.ref}`;
    case "managed":
      return `managed runtime ${runtime.id}`;
  }
}

function environmentLead(
  environment: Exclude<StepSummaryEnvironment, { kind: "worker" }>,
): CardFooterItem {
  switch (environment.kind) {
    case "named":
      return {
        text: environment.name,
        label:
          environment.runtime === null
            ? `Runs in the named environment ${environment.name}`
            : `Runs in the named environment ${environment.name}: ${describeRuntime(environment.runtime)}`,
      };
    case "inline":
      return inlineLead(environment.runtime);
  }
}

function inlineLead(runtime: StepSummaryRuntime | null): CardFooterItem {
  switch (runtime?.kind) {
    case undefined:
    case "devcontainer":
      return {
        text: "devcontainer",
        label:
          runtime?.config === undefined
            ? "Runs in the repo's devcontainer"
            : `Runs in the repo's devcontainer: ${runtime.config}`,
      };
    case "host":
      return { text: "host", label: "Runs on the host" };
    case "image":
      return { text: "image", label: `Runs in the image ${runtime.ref}` };
    case "managed":
      return {
        text: "managed",
        label: `Runs in the managed runtime ${runtime.id}`,
      };
  }
}

function describeRuntime(runtime: StepSummaryRuntime): string {
  switch (runtime.kind) {
    case "devcontainer":
      return runtime.config === undefined
        ? "the repo's devcontainer"
        : `devcontainer ${runtime.config}`;
    case "host":
      return "host";
    case "image":
      return `image ${runtime.ref}`;
    case "managed":
      return `managed runtime ${runtime.id}`;
  }
}

function connectorItems(
  connectors: readonly StepSummaryConnector[],
  marks: ConnectorLookup,
): CardFooterItem[] {
  const items = connectors.map(({ id, server }) => ({
    label: marks.label(id, server),
    icon: marks.mark(id, server),
  }));
  if (items.length <= MAX_FOOTER_MARKS) return items;
  const shown = items.slice(0, MAX_FOOTER_MARKS - 1);
  const hidden = items.slice(MAX_FOOTER_MARKS - 1);
  return [
    ...shown,
    {
      label: `Also uses ${hidden.map((item) => item.label).join(", ")}`,
      text: `+${String(hidden.length)}`,
    },
  ];
}
