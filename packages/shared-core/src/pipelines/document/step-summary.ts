/**
 * A step's summary for the graph's card footer: where the step runs and
 * which connectors it can use. Every producer (the API, the local studio,
 * the template preview) builds it with `summarizeStep`, so they agree.
 */
import { z } from "zod";
import { currentCatalogConnectorId } from "../../connections/catalog-connector-ids";
import { environmentRuntimeReadSchema } from "../../environment";
import type { NodeEnvironment } from "./schema";

export const stepSummaryEnvironmentSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("named"),
    name: z.string(),
    runtime: environmentRuntimeReadSchema.nullable(),
  }),
  z.object({
    kind: z.literal("inline"),
    runtime: environmentRuntimeReadSchema.nullable(),
  }),
  z.object({ kind: z.literal("worker") }),
]);

export const stepSummaryConnectorSchema = z.object({
  id: z.string().nullable(),
  server: z.string(),
});

/** The node-independent part of a summary: what `summarizeStep` returns. */
export const stepSummaryBodySchema = z.object({
  stepKey: z.string(),
  environment: stepSummaryEnvironmentSchema,
  connectors: z.array(stepSummaryConnectorSchema),
});

/**
 * The environment a step itself says, when a node chose another: a named
 * environment, an inline one (`runtime: null` when it sets none, i.e. the
 * repo's devcontainer), or the repo default.
 */
export const stepSummaryStepEnvironmentSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("named"), name: z.string() }),
  z.object({
    kind: z.literal("inline"),
    runtime: environmentRuntimeReadSchema.nullable(),
  }),
  z.object({ kind: z.literal("default") }),
]);

/**
 * A node that chooses its step's environment (ADR 0039): what the step says
 * (`stepEnvironment`) and the node's input bindings. The summary's
 * `environment` is then the node's.
 */
export const stepSummaryOverrideSchema = z.object({
  stepEnvironment: stepSummaryStepEnvironmentSchema,
  inputs: z.record(z.string(), z.string()),
});

/** Keyed by graph node, so a per-node override needs no reshape. */
export const stepSummarySchema = stepSummaryBodySchema.extend({
  nodeId: z.string(),
  override: stepSummaryOverrideSchema.nullable(),
});

export type StepSummaryEnvironment = z.output<
  typeof stepSummaryEnvironmentSchema
>;
export type StepSummaryConnector = z.output<typeof stepSummaryConnectorSchema>;
export type StepSummaryBody = z.output<typeof stepSummaryBodySchema>;
export type StepSummaryStepEnvironment = z.output<
  typeof stepSummaryStepEnvironmentSchema
>;
export type StepSummaryOverride = z.output<typeof stepSummaryOverrideSchema>;
export type StepSummary = z.output<typeof stepSummarySchema>;

export type StepSummaryRuntime = z.output<typeof environmentRuntimeReadSchema>;

/**
 * What `summarizeStep` reads from a step definition. A stored step
 * definition (environment read by core's `environmentRefReadSchema`) and a local
 * `StepDefinitionSpec` both fit it as they are. `environment: null` is the
 * repository's default environment.
 */
export type SummarizableStep = {
  readonly key: string;
  readonly kind: string;
  readonly environment:
    | { readonly kind: "named"; readonly name: string }
    | {
        readonly kind: "inline";
        readonly runtime?: StepSummaryRuntime | undefined;
      }
    | null;
  readonly opencodeMcpJson: Readonly<
    Record<string, SummarizableMcpServer>
  > | null;
};

/** What `summarizeStep` reads from an `opencodeMcpJson` entry. */
export type SummarizableMcpServer = {
  readonly type: string;
  readonly auth?: { readonly connection: string } | undefined;
};

/** A named environment's runtime; `null` or `undefined` when unknown. */
export type ResolveNamedEnvironment = (
  name: string,
) => StepSummaryRuntime | null | undefined;

/**
 * A step's environment and connectors. Producers add the graph node's id
 * (`{ nodeId, ...summarizeStep(step) }`), since one step can sit on several
 * nodes. Without `resolveNamed`, or when it has no answer, a named
 * environment's runtime is `null`. Connectors are sorted by server name:
 * stored `opencodeMcpJson` is jsonb, which doesn't keep authored key order,
 * so sorting keeps every producer's footers in the same order.
 */
export function summarizeStep(
  step: SummarizableStep,
  resolveNamed?: ResolveNamedEnvironment,
): StepSummaryBody {
  return {
    stepKey: step.key,
    environment: summarizeEnvironment(step, resolveNamed),
    connectors: Object.entries(step.opencodeMcpJson ?? {})
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([server, entry]) => ({
        id: catalogConnectorId(server, entry),
        server,
      })),
  };
}

/** What `summarizeNode` reads from a step node: its id and its environment, if it chooses one. */
export type SummarizableNode = {
  readonly nodeId: string;
  readonly environment?: NodeEnvironment | undefined;
};

/**
 * A step node's summary: `summarizeStep`, except that a node choosing its
 * own environment (ADR 0039) runs there, and `override` says what the step
 * itself says: a named environment, an inline one or the repo default. An
 * MCP tool step runs on the worker either way.
 */
export function summarizeNode(
  node: SummarizableNode,
  step: SummarizableStep,
  resolveNamed?: ResolveNamedEnvironment,
): StepSummary {
  const chosen = node.environment;
  if (chosen === undefined || step.kind === "mcp_tool") {
    return {
      nodeId: node.nodeId,
      ...summarizeStep(step, resolveNamed),
      override: null,
    };
  }
  const summary = summarizeStep(
    { ...step, environment: { kind: "named", name: chosen.name } },
    resolveNamed,
  );
  return {
    nodeId: node.nodeId,
    ...summary,
    override: {
      stepEnvironment: stepOwnEnvironment(step.environment),
      inputs: { ...chosen.inputs },
    },
  };
}

function stepOwnEnvironment(
  environment: SummarizableStep["environment"],
): StepSummaryStepEnvironment {
  if (environment === null) return { kind: "default" };
  if (environment.kind === "named") {
    return { kind: "named", name: environment.name };
  }
  return { kind: "inline", runtime: environment.runtime ?? null };
}

function summarizeEnvironment(
  step: SummarizableStep,
  resolveNamed: ResolveNamedEnvironment | undefined,
): StepSummaryEnvironment {
  if (step.kind === "mcp_tool") return { kind: "worker" };
  const environment = step.environment;
  if (environment?.kind === "named") {
    return {
      kind: "named",
      name: environment.name,
      runtime: resolveNamed?.(environment.name) ?? null,
    };
  }
  return { kind: "inline", runtime: environment?.runtime ?? null };
}

/**
 * The catalog connector a server entry uses, or `null`. A remote (or ref)
 * entry that signs in names its connection in `auth.connection`, which a
 * catalog handle sets to the connector id. A serialized local entry keeps
 * no connector id (`openCodeMcpLocalConfigSchema` is strict), so the server
 * key is matched against the catalog instead: a catalog handle's server
 * name is its connector id, e.g. `playwright`. A connector's id before a
 * rename (`github`) names its current one.
 */
function catalogConnectorId(
  server: string,
  entry: SummarizableMcpServer,
): string | null {
  const connection = entry.auth?.connection;
  const fromConnection =
    connection === undefined ? null : currentCatalogConnectorId(connection);
  return fromConnection ?? currentCatalogConnectorId(server);
}
