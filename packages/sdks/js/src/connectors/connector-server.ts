/**
 * The MCP server a connector's backend compiles to (plan decision 11): its
 * id as the server's name, its URL filled with the default option choices,
 * `auth: { connection: id }` when it signs in, and its inline `Env.*` values
 * as placeholders plus the server's own `vars` (see
 * `compile-connector-env.ts`). `compile-connectors.ts` turns it into the wire
 * `opencodeMcpJson` entry.
 */
import {
  ENV_VAR_NAME_PATTERN,
  isReservedEnvVarName,
  type EnvVarSpecInput,
} from "../env-vars";
import { normalizeEnv } from "../steps/env";
import {
  parseMcpServer,
  type McpServerConfig,
  type McpServerDefinition,
} from "../steps/mcp-server-config";
import type { ConnectorBackend } from "./backend";
import {
  compileEnvironment,
  compileHeaders,
  varCollector,
} from "./compile-connector-env";
import {
  defaultConnectorChoices,
  fillConnectorTemplate,
} from "./connector-urls";
import type { ConnectorAuth, ConnectorOption } from "./define-connector";
import { AuthoringError } from "../pipelines/errors";

/** What a connector's server is built from. */
export type ConnectorServerSource = {
  readonly id: string;
  readonly options: Readonly<Record<string, ConnectorOption>>;
  readonly auth?: ConnectorAuth;
  readonly backend?: ConnectorBackend;
};

/** A connector's compiled server and the variables its placeholders read. */
export type ConnectorServerDefinition = McpServerDefinition & {
  /** The server's own variables, in the `envJson` wire shape. */
  readonly vars: readonly EnvVarSpecInput[];
};

function signsIn(source: ConnectorServerSource): boolean {
  return Object.keys(source.auth ?? {}).length > 0;
}

function connectionAuth(source: ConnectorServerSource): {
  auth?: { connection: string };
} {
  return signsIn(source) ? { auth: { connection: source.id } } : {};
}

function defaultUrl(source: ConnectorServerSource, template: string): string {
  return fillConnectorTemplate(template, defaultConnectorChoices(source));
}

function omit<T extends object, K extends keyof T>(
  value: T,
  keys: readonly K[],
): Omit<T, K> {
  return Object.fromEntries(
    Object.entries(value).filter(([key]) => !keys.includes(key as K)),
  ) as Omit<T, K>;
}

function serverConfig(
  source: ConnectorServerSource,
  backend: ConnectorBackend,
  vars: ReturnType<typeof varCollector>,
): McpServerConfig {
  switch (backend.type) {
    case "mcp-remote": {
      const { url, headers } = backend;
      const fields = omit(backend, ["type", "url", "headers"]);
      const compiledHeaders =
        headers === undefined ? undefined : compileHeaders(headers, vars);
      return {
        type: "remote",
        name: source.id,
        url: defaultUrl(source, url),
        ...structuredClone(fields),
        ...(compiledHeaders === undefined ? {} : { headers: compiledHeaders }),
        ...connectionAuth(source),
      };
    }
    case "mcp-local": {
      const { command, environment } = backend;
      const fields = omit(backend, ["type", "command", "environment"]);
      const compiled =
        environment === undefined
          ? undefined
          : compileEnvironment(environment, vars);
      return {
        type: "local",
        name: source.id,
        command: [...command],
        ...structuredClone(fields),
        ...(compiled === undefined ? {} : { environment: compiled }),
      };
    }
    case "mcp-ref": {
      const { name } = backend;
      const fields = omit(backend, ["type", "name"]);
      return {
        type: "ref",
        name,
        ...structuredClone(fields),
        ...connectionAuth(source),
      };
    }
    case "http-api":
      return {
        type: "remote",
        name: source.id,
        url: defaultUrl(source, backend.baseUrl),
        ...connectionAuth(source),
      };
  }
}

/**
 * The connector's compiled server, or `undefined` for a connector without a
 * `backend`. Throws on a backend that can't be compiled.
 */
export function connectorServerDefinition(
  source: ConnectorServerSource,
): ConnectorServerDefinition | undefined {
  if (source.backend === undefined) return undefined;
  const label = `defineConnector "${source.id}"`;
  const collector = varCollector(label);
  const definition = parseMcpServer(
    label,
    serverConfig(source, source.backend, collector),
  );
  const vars = normalizeEnv(collector.vars) ?? [];
  for (const { name } of vars) {
    if (!ENV_VAR_NAME_PATTERN.test(name)) {
      throw new AuthoringError(
        "CONNECTOR_VAR_NAME_INVALID",
        `${label}: variable "${name}" must match ${String(ENV_VAR_NAME_PATTERN)}.`,
      );
    }
    if (isReservedEnvVarName(name)) {
      throw new AuthoringError(
        "CONNECTOR_VAR_NAME_RESERVED",
        `${label}: variable "${name}" is reserved for Scarn.`,
      );
    }
  }
  return { ...definition, vars };
}

/** The error for mounting, under `key`, a connector with no backend. */
export function noBackendError(key: string, connectorId: string): Error {
  return new Error(
    `connectors.${key}: defineConnector "${connectorId}" has no backend, so it can't be mounted.`,
  );
}

/**
 * The server a step mounts under `key` for `connector`. Throws for a
 * connector with nothing to serve.
 */
export function mountedConnectorServer(
  key: string,
  connector: ConnectorServerSource,
): ConnectorServerDefinition {
  const definition = connectorServerDefinition(connector);
  if (definition === undefined) throw noBackendError(key, connector.id);
  return definition;
}
