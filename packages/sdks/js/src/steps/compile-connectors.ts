import type { EnvVarSpecInput, EnvVarsInput } from "../env-vars";
import type {
  HealthCheck,
  McpServer as OpenCodeMcpServerConfig,
} from "../generated/types.gen";
import { containsBasicPlaceholder } from "./mcp-server-fields";
import type { OpenCodeMcpServers } from "./step-definition-spec";
import type { ResolvedMcpCheck } from "../connectors/connector-checks";
import {
  isConnector,
  resolveConnectorChecks,
  type Connector,
} from "../connectors/define-connector";
import {
  mountedConnectorServer,
  type ConnectorServerDefinition,
} from "../connectors/connector-server";
import { compileMachineKeys } from "../connectors/compile-machine-keys";
import { AuthoringError } from "../pipelines/errors";

/**
 * Compiles a step's `connectors` into wire fields: each connector's server
 * (`opencodeMcpJson`), keyed as the step mounts it, carrying the server's own
 * worker vars independently from the step environment, and its health checks.
 */

type WorkerVar = EnvVarSpecInput & { applies: "agent" };

export type CompiledConnectors = {
  opencodeMcpJson: OpenCodeMcpServers;
  healthChecks: HealthCheck[];
};

export type CompiledConnector = {
  server: OpenCodeMcpServerConfig;
  healthChecks: HealthCheck[];
};

export type StepConnectorFields = {
  opencodeMcpJson: OpenCodeMcpServers | null;
  healthChecksJson: HealthCheck[] | null;
  envJson: EnvVarsInput | null;
};

/**
 * The server's variables, which always apply to the agent: MCP servers run
 * inside it. A server with `auth` gets none: the connection authenticates it.
 */
function compileVars(
  key: string,
  definition: ConnectorServerDefinition,
): WorkerVar[] {
  if (definition.type !== "local" && definition.server.auth !== undefined) {
    return [];
  }
  return definition.vars.map((spec): WorkerVar =>
    spec.source === "inherit"
      ? { ...spec, mcp: key, applies: "agent" }
      : { ...spec, applies: "agent" },
  );
}

function compileServer(
  key: string,
  definition: ConnectorServerDefinition,
): OpenCodeMcpServerConfig {
  const workerVars = compileVars(key, definition);
  const metadata = workerVars.length > 0 ? { workerVars } : {};
  switch (definition.type) {
    case "ref":
      return {
        type: "ref",
        ...(definition.name !== key ? { name: definition.name } : {}),
        ...structuredClone(definition.server),
        ...metadata,
      };
    case "local":
      return {
        type: "local",
        ...structuredClone(definition.server),
        ...metadata,
      };
    case "remote":
      return {
        type: "remote",
        ...structuredClone(definition.server),
        ...metadata,
      };
  }
}

/**
 * A connection-auth `remote` server with the connector's `machineKeys`
 * (see `compile-machine-keys.ts`), so the worker can serve it with a
 * machine's own key.
 */
function withMachineKeys(
  server: OpenCodeMcpServerConfig,
  connector: Connector,
): OpenCodeMcpServerConfig {
  if (server.type !== "remote" || server.auth === undefined) return server;
  const machineKeys = compileMachineKeys(connector);
  return machineKeys === undefined ? server : { ...server, machineKeys };
}

function checksOf(
  key: string,
  resolved: readonly ResolvedMcpCheck[],
): HealthCheck[] {
  return resolved
    .filter((resolved) => resolved.enabled)
    .map(({ name, check }) => ({
      kind: "tool" as const,
      mcp: key,
      name: `${key}.${name}`,
      tool: check.tool,
      ...(check.args !== undefined ? { args: check.args } : {}),
      ...(check.timeoutSeconds !== undefined
        ? { timeoutSeconds: check.timeoutSeconds }
        : {}),
      serialGroup: check.serialGroup ?? key,
      severity: check.severity ?? "required",
    }));
}

function assertConnector(key: string, connector: Connector): void {
  if (!isConnector(connector)) {
    throw new AuthoringError(
      "STEP_CONNECTOR_INVALID",
      `connectors.${key}: expected a value from defineConnector().`,
    );
  }
}

/**
 * Compiles one mounted connector, under the step's key for it, to its server
 * config and health checks. Throws for a value that isn't a connector, and
 * for one with nothing to serve.
 */
export function compileConnector(
  key: string,
  connector: Connector,
): CompiledConnector {
  assertConnector(key, connector);
  return {
    server: withMachineKeys(
      compileServer(key, mountedConnectorServer(key, connector)),
      connector,
    ),
    healthChecks: checksOf(key, resolveConnectorChecks(connector)),
  };
}

/** `compileConnector` over a step's `connectors`, keyed as the step mounts them. */
export function compileConnectors(
  connectors: Readonly<Record<string, Connector>>,
  stepKey: string,
): CompiledConnectors {
  const compiled: CompiledConnectors = {
    opencodeMcpJson: {},
    healthChecks: [],
  };
  for (const [key, connector] of Object.entries(connectors)) {
    let entry: CompiledConnector;
    try {
      entry = compileConnector(key, connector);
    } catch (error) {
      const message = `Step "${stepKey}" ${error instanceof Error ? error.message : String(error)}`;
      if (error instanceof AuthoringError) {
        throw new AuthoringError(error.code, message, error.site);
      }
      throw new Error(message);
    }
    compiled.opencodeMcpJson[key] = entry.server;
    compiled.healthChecks.push(...entry.healthChecks);
  }
  return compiled;
}

/**
 * Throws when an agent step mounts a connector whose headers use
 * `{basic:…}`: OpenCode can't read it, and the worker only substitutes it
 * for the MCP calls it makes itself (code and MCP tool steps).
 */
export function assertNoAgentBasicPlaceholders(
  stepKey: string,
  connectors: Readonly<Record<string, Connector>> | undefined,
): void {
  for (const [key, connector] of Object.entries(connectors ?? {})) {
    if (!isConnector(connector) || connector.backend === undefined) continue;
    const definition = mountedConnectorServer(key, connector);
    if (definition.type !== "remote") continue;
    if (!containsBasicPlaceholder(definition.server.headers)) continue;
    throw new AuthoringError(
      "STEP_CONNECTOR_BASIC_UNSUPPORTED",
      `Step "${stepKey}" connectors.${key}: headers use {basic:USER_VAR:PASS_VAR}, which an agent's OpenCode can't read. Use the connector from a code step or an MCP tool step.`,
    );
  }
}

function nonEmpty<T>(items: T[]): T[] | null {
  return items.length > 0 ? items : null;
}

/**
 * Merges compiled `connectors` into the step's own fields: connector checks
 * run before the step's own. Variable declarations stay on each server until
 * worker resolution.
 */
export function mergeStepConnectors(
  stepKey: string,
  input: {
    connectors: Readonly<Record<string, Connector>> | undefined;
    healthChecks: HealthCheck[] | null | undefined;
    envJson: EnvVarsInput | null;
  },
): StepConnectorFields {
  const connectors = input.connectors ?? {};
  if (Object.keys(connectors).length === 0) {
    return {
      opencodeMcpJson: null,
      healthChecksJson: input.healthChecks ?? null,
      envJson: input.envJson,
    };
  }
  const compiled = compileConnectors(connectors, stepKey);
  return {
    opencodeMcpJson: compiled.opencodeMcpJson,
    healthChecksJson: nonEmpty([
      ...compiled.healthChecks,
      ...(input.healthChecks ?? []),
    ]),
    envJson: input.envJson,
  };
}
