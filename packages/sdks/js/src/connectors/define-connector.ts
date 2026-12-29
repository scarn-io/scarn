/**
 * `defineConnector`: one entry of the connector catalog (ADR 0035). A
 * connector is a service Scarn knows: its id, label, sign-in methods (`auth`), its
 * connector options and, when the service has one, its backend, health
 * checks and tool catalog.
 *
 * The connector is the handle (plan decision 2): an immutable value, built by
 * `createHandle` in `connector-handle.ts`, whose `tools` holds one tool
 * reference per catalog entry (`connector.tools.<tool>.step()` makes a tool
 * step) and whose health-check methods and `withTools` each return a new
 * connector. A connector without a `backend` serves nothing and can't be
 * mounted.
 *
 * Templates (`{name}`) in the backend URL may name only options; header
 * templates may name options and the method's fields. Option choices are a
 * fixed list, so every URL a connector can reach is known in code.
 */
import type { McpTool, McpToolCatalog } from "../steps/mcp-tool-catalog";
import { createMcpToolRef } from "../steps/define-mcp-tool-step";
import type { McpToolRefs } from "../steps/define-mcp-tool-step";
import {
  deepFreeze,
  resolveChecks,
  type McpCheckInput,
  type McpCheckPatch,
  type McpOp,
  type ResolvedMcpCheck,
} from "./connector-checks";
import {
  CONNECTOR_REGISTRY,
  createHandle,
  type HandleKind,
} from "./connector-handle";
import { reviveConnectorBackend, type ConnectorBackend } from "./backend";
import { connectorConfigProblems } from "./connector-config-problems";
import { AuthoringError } from "../pipelines/errors";

export * from "./connector-config-problems";
export * from "./connector-urls";
export { connectorCatalog, isConnector } from "./connector-handle";

/** A connector option: a fixed set of choices (value → label) with a default. */
export type ConnectorOption = {
  readonly label: string;
  /** The env var a machine sets to pick a choice (a machine override). */
  readonly env?: string;
  readonly default: string;
  readonly choices: Readonly<Record<string, string>>;
};

/** A field of an `apiKey` method; a key connection points it at a secret. */
export type ApiKeyField = {
  readonly label: string;
  /** The env var a machine sets to override the connection (a machine override). */
  readonly env: string;
};

/** An OAuth client supplied with the connector, for a project connector. */
export type OAuthClient = {
  readonly id: string;
  readonly redirectUri?: string;
};

export type OAuthSignInMethod = {
  readonly type: "oauth";
  readonly label?: string;
  readonly scopes?: readonly string[];
  readonly client?: OAuthClient;
};

export type ApiKeySignInMethod = {
  readonly type: "apiKey";
  readonly label: string;
  readonly fields: Readonly<Record<string, ApiKeyField>>;
  /** Header name → template over the method's fields and the connector's options. */
  readonly headers: Readonly<Record<string, string>>;
};

export type SignInMethod = OAuthSignInMethod | ApiKeySignInMethod;

/** Sign-in methods keyed by method id; the first listed is the one the connect dialog suggests. */
export type ConnectorAuth = Readonly<Record<string, SignInMethod>>;

export type SignInMethodType = SignInMethod["type"];

export type ConnectorConfigBase = {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly options?: Readonly<Record<string, ConnectorOption>>;
  /** How to sign in to the service; left out when there's nothing to sign in to. */
  readonly auth?: ConnectorAuth;
  /**
   * The host names of the service's own REST API (e.g. `api.github.com`).
   * A custom HTTP connection to one of them is pointed at this connector.
   */
  readonly apiHosts?: readonly string[];
  /** Health checks on the connector's MCP server, keyed by check name. */
  readonly healthChecks?: Readonly<Record<string, McpCheckInput>>;
};

export type DefineConnectorConfig<
  TTools extends Record<string, McpTool> = Record<string, McpTool>,
> = ConnectorConfigBase &
  (
    | {
        readonly backend?: undefined;
        readonly tools?: undefined;
      }
    | {
        readonly backend: ConnectorBackend;
        readonly tools?: McpToolCatalog<TTools>;
      }
  );

/** The tools a connector has: a catalog's tool map, or `undefined` without one. */
export type ConnectorTools = Record<string, McpTool> | undefined;

/** Whether a connector has a `backend`, has none, or either. */
export type ConnectorShape = "backend" | "library" | "any";

type ShapeFields<S extends ConnectorShape> = {
  backend: { readonly backend: ConnectorBackend };
  library: { readonly backend?: undefined };
  any: { readonly backend?: ConnectorBackend };
}[S];

type ConnectorFields = ConnectorConfigBase & {
  readonly options: Readonly<Record<string, ConnectorOption>>;
  /** The health-check op log the builder methods append to. */
  readonly overrides: readonly McpOp[];
};

export interface ConnectorMethods<
  S extends ConnectorShape,
  TTools extends ConnectorTools,
> {
  overrideCheck(name: string, patch: McpCheckPatch): ConnectorOf<S, TTools>;
  disableCheck(name: string): ConnectorOf<S, TTools>;
  enableCheck(name: string): ConnectorOf<S, TTools>;
  addCheck(name: string, check: McpCheckInput): ConnectorOf<S, TTools>;
  disableAllChecks(): ConnectorOf<S, TTools>;
  /**
   * Binds `catalog` and returns a new connector whose `tools` has one tool
   * reference per catalog entry. Replaces any earlier catalog; throws on a
   * connector with nothing to serve the tools.
   */
  withTools<TCatalogTools extends Record<string, McpTool>>(
    catalog: McpToolCatalog<TCatalogTools>,
  ): ConnectorOf<S, TCatalogTools>;
}

type ConnectorToolRefs<TTools extends ConnectorTools> =
  TTools extends Record<string, McpTool>
    ? { readonly tools: McpToolRefs<TTools> }
    : unknown;

type ConnectorOf<
  S extends ConnectorShape,
  TTools extends ConnectorTools,
> = ConnectorFields &
  ShapeFields<S> &
  ConnectorMethods<S, TTools> &
  ConnectorToolRefs<TTools>;

/**
 * A catalog entry: its fields, health-check op log and builder methods and,
 * with a catalog bound, its tool references (`tools`). `backend` is
 * `undefined` for a connector that can't be mounted.
 */
export type Connector<TTools extends ConnectorTools = ConnectorTools> =
  ConnectorOf<"any", TTools>;

/** A connector written with `backend`: one a step can mount. */
export type BackendConnector<TTools extends ConnectorTools = ConnectorTools> =
  ConnectorOf<"backend", TTools>;

/** A connector without a `backend`: library code only. */
export type LibraryConnector = ConnectorOf<"library", undefined>;

/**
 * A connector a step can mount under `connectors`: one with a `backend`. A
 * `LibraryConnector` isn't one.
 */
export type MountableConnector = BackendConnector;

/** The connector's sign-in methods in catalog order; empty without `auth`. */
export function connectorSignInMethods(
  connector: Pick<Connector, "auth">,
): [id: string, method: SignInMethod][] {
  return Object.entries(connector.auth ?? {});
}

/** True when the connector signs in with a connection: it has `auth`. */
export function connectorSignsIn(connector: Pick<Connector, "auth">): boolean {
  return connectorSignInMethods(connector).length > 0;
}

/** A connector with no `auth` has no connection: each machine sets it up itself. */
export function isSetOnEachMachine(
  connector: Pick<Connector, "auth">,
): boolean {
  return !connectorSignsIn(connector);
}

type ConnectorState = ConnectorFields & {
  readonly backend?: ConnectorBackend;
};

function connectorLabel(state: Pick<ConnectorState, "id">): string {
  return `defineConnector "${state.id}"`;
}

const CONNECTOR_KIND: HandleKind<ConnectorState> = {
  label: connectorLabel,
  checks: (state) => state.healthChecks ?? {},
  registry: CONNECTOR_REGISTRY,
  assertCanBindTools: (state) => {
    if (state.backend !== undefined) return;
    throw new AuthoringError(
      "CONNECTOR_TOOLS_NO_BACKEND",
      `${connectorLabel(state)}.withTools: the connector has no backend to serve tools.`,
    );
  },
  toolRef: (handle, catalogKey, tool) =>
    createMcpToolRef(handle as Connector, catalogKey, tool),
};

/**
 * Replays a connector's op log over its health checks and returns every
 * check with its patched fields and whether it is enabled.
 */
export function resolveConnectorChecks(
  connector: Pick<Connector, "healthChecks" | "overrides">,
): ResolvedMcpCheck[] {
  return resolveChecks(connector.healthChecks ?? {}, connector.overrides);
}

/**
 * Defines a catalog connector. Throws when a template names something that
 * isn't an option or field, an option and field share a name, a default
 * isn't a choice, or the backend is invalid or can't be used with `auth`.
 */
export function defineConnector<TTools extends Record<string, McpTool>>(
  config: DefineConnectorConfig<TTools> & {
    readonly backend: ConnectorBackend;
    readonly tools: McpToolCatalog<TTools>;
  },
): BackendConnector<TTools>;
export function defineConnector(
  config: DefineConnectorConfig & {
    readonly backend: ConnectorBackend;
    readonly tools?: undefined;
  },
): BackendConnector<undefined>;
export function defineConnector(
  config: DefineConnectorConfig & { readonly backend?: undefined },
): LibraryConnector;
export function defineConnector(config: DefineConnectorConfig): Connector {
  const problems = connectorConfigProblems(config);
  if (problems.length > 0) {
    throw new AuthoringError(
      "CONNECTOR_INVALID",
      `defineConnector "${config.id}": ${problems.join("; ")}`,
    );
  }
  const options = structuredClone(config.options ?? {});
  const auth =
    config.auth === undefined ? undefined : structuredClone(config.auth);
  const backend =
    config.backend === undefined
      ? undefined
      : reviveConnectorBackend(structuredClone(config.backend));
  const healthChecks =
    config.healthChecks === undefined
      ? undefined
      : structuredClone(config.healthChecks);
  const state: ConnectorState = {
    id: config.id,
    label: config.label,
    description: config.description,
    options: deepFreeze(options),
    ...(auth === undefined ? {} : { auth: deepFreeze(auth) }),
    ...(config.apiHosts === undefined
      ? {}
      : { apiHosts: Object.freeze([...config.apiHosts]) }),
    ...(backend === undefined ? {} : { backend: deepFreeze(backend) }),
    ...(healthChecks === undefined
      ? {}
      : { healthChecks: deepFreeze(healthChecks) }),
    overrides: Object.freeze([]),
  };
  return createHandle(
    CONNECTOR_KIND,
    state,
    config.tools,
  ) as unknown as Connector;
}
