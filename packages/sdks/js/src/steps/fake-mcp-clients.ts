/**
 * Fake `context.connectors` clients for unit-testing a code step's `fn`
 * without a Scarn run (ADR 0016). `createFakeConnectorClients(connectors,
 * fakes)`, keyed like the step's `connectors`, returns `ConnectorClients`
 * typed from the same catalogs, whose calls go to the given fake functions
 * instead of the worker's MCP bridge.
 *
 * Arguments and results go through the same validation as the real client:
 * a fake for a tool with an `output` schema returns that output, and one for
 * a tool without returns an MCP content result. A fake may throw any MCP
 * error class to exercise an error path. Calling a tool with no fake throws
 * `McpUnavailableError`.
 *
 * The untyped `call(toolName, args)` always goes to the server's `call` fake,
 * which returns an MCP content result.
 */
import type { McpToolContentResult } from "../pipelines/types";
import type { McpTool } from "./mcp-tool-catalog";
import type { MountableConnector } from "../connectors/define-connector";
import {
  buildConnectorClients,
  type ConnectorClients,
  type ConnectorToolsOf,
  type McpInvocation,
} from "./code-step-mcp-client";
import { McpUnavailableError } from "./mcp-errors";
import type { McpToolStepResult } from "./define-mcp-tool-step";

/** A fake for one catalog tool: it gets the parsed arguments. */
export type FakeMcpTool<TTool extends McpTool> = (
  args: TTool["input"]["_output"],
) => Promise<McpToolStepResult<TTool>> | McpToolStepResult<TTool>;

/** A fake for the untyped `call` escape hatch. */
export type FakeMcpCall = (
  tool: string,
  args: Record<string, unknown>,
) => Promise<McpToolContentResult> | McpToolContentResult;

/** The fakes for one connector: any of its catalog tools, plus an optional `call` fake. */
export type FakeConnectorClient<TConnector extends MountableConnector> =
  FakeMcpTools<ConnectorToolsOf<TConnector>> & { readonly call?: FakeMcpCall };

type FakeMcpTools<TTools extends Record<string, McpTool>> = {
  readonly [K in keyof TTools as K extends "call" ? never : K]?: FakeMcpTool<
    TTools[K]
  >;
};

/** The fakes for a step's `connectors`; connectors and tools left out have none. */
export type FakeConnectorClients<
  TConnectors extends Record<string, MountableConnector>,
> = {
  readonly [K in keyof TConnectors]?: FakeConnectorClient<TConnectors[K]>;
};

type AnyFake = (...args: unknown[]) => unknown;

function missingFake(call: McpInvocation, faked: string): McpUnavailableError {
  return new McpUnavailableError(
    `MCP tool ${call.server}.${call.toolName} has no fake. Add ${call.server}.${faked} to createFakeConnectorClients(...).`,
    "no_fake",
    `no fake for ${call.server}.${faked}`,
  );
}

/**
 * Fake `context.connectors` clients for a code step's `connectors`, for unit
 * tests:
 * `fn(input, { artifactsDir, fail: failStep, run: createFakeRun(), connectors: createFakeConnectorClients({ notion }, { notion: { search: async (args) => … } }) })`.
 */
export function createFakeConnectorClients<
  TConnectors extends Record<string, MountableConnector>,
>(
  connectors: TConnectors,
  fakes: FakeConnectorClients<TConnectors> = {},
): ConnectorClients<TConnectors> {
  const fakeFor = (server: string, key: string): AnyFake | undefined => {
    const serverFakes = (
      fakes as Record<string, Record<string, unknown> | undefined>
    )[server];
    const fake = serverFakes?.[key];
    return typeof fake === "function" ? (fake as AnyFake) : undefined;
  };

  return buildConnectorClients(connectors, async (call) => {
    if (call.catalogKey !== undefined) {
      const fake = fakeFor(call.server, call.catalogKey);
      if (fake === undefined) throw missingFake(call, call.catalogKey);
      const value = await fake(call.args);
      return { kind: "value", value };
    }
    const callFake = fakeFor(call.server, "call");
    if (callFake === undefined) throw missingFake(call, "call");
    const value = await callFake(call.toolName, call.args);
    return { kind: "value", value };
  });
}
