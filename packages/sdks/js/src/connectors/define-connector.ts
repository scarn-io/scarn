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
import type { AutomationEvent } from "../automations/events";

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

/**
 * Sign in as the project's GitHub App installation. It has no fields or
 * headers: the credential is the project's `github_app` integration, so it
 * only signs in an `Http.api` backend on `https://api.github.com`.
 */
export type GitHubAppSignInMethod = {
  readonly type: "githubApp";
  readonly label?: string;
};

export type SignInMethod =
  | OAuthSignInMethod
  | ApiKeySignInMethod
  | GitHubAppSignInMethod;

/** Sign-in methods keyed by method id; the first listed is the one the connect dialog suggests. */
export type ConnectorAuth = Readonly<Record<string, SignInMethod>>;

export type SignInMethodType = SignInMethod["type"];

/**
 * The automation events a connector's integration delivers, keyed by a short
 * name (`githubApp.events.issues` is `"integrations.github.issues"`). Only
 * catalog connectors may declare them.
 */
export type ConnectorEvents = Readonly<Record<string, AutomationEvent>>;

export type ConnectorConfigBase = {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly options?: Readonly<Record<string, ConnectorOption>>;
  /** How to sign in to the service; left out when there's nothing to sign in to. */
  readonly auth?: ConnectorAuth;
  /** The automation events the connector's integration delivers. */
  readonly events?: ConnectorEvents;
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

type ConnectorFields = Omit<ConnectorConfigBase, "events"> & {
  readonly options: Readonly<Record<string, ConnectorOption>>;
  /** The health-check op log the builder methods append to. */
  readonly overrides: readonly McpOp[];
};

/** The events a connector declares: an `events` map, or `undefined` without one. */
export type ConnectorEventsParam = ConnectorEvents | undefined;

export type ConnectorMethods<
  S extends ConnectorShape,
  TTools extends ConnectorTools,
  TEvents extends ConnectorEventsParam = ConnectorEventsParam,
> = {
  overrideCheck(
    name: string,
    patch: McpCheckPatch,
  ): ConnectorOf<S, TTools, TEvents>;
  disableCheck(name: string): ConnectorOf<S, TTools, TEvents>;
  enableCheck(name: string): ConnectorOf<S, TTools, TEvents>;
  addCheck(name: string, check: McpCheckInput): ConnectorOf<S, TTools, TEvents>;
  disableAllChecks(): ConnectorOf<S, TTools, TEvents>;
  /**
   * Binds `catalog` and returns a new connector whose `tools` has one tool
   * reference per catalog entry. Replaces any earlier catalog; throws on a
   * connector with nothing to serve the tools.
   */
  withTools<TCatalogTools extends Record<string, McpTool>>(
    catalog: McpToolCatalog<TCatalogTools>,
  ): ConnectorOf<S, TCatalogTools, TEvents>;
};

type ConnectorToolRefs<TTools extends ConnectorTools> =
  TTools extends Record<string, McpTool>
    ? { readonly tools: McpToolRefs<TTools> }
    : unknown;

/** `events` typed as the declared map, so each entry keeps its literal. */
type ConnectorEventRefs<TEvents extends ConnectorEventsParam> = [
  TEvents,
] extends [undefined]
  ? { readonly events?: undefined }
  : [ConnectorEvents] extends [TEvents]
    ? { readonly events?: ConnectorEvents }
    : { readonly events: TEvents };

type ConnectorOf<
  S extends ConnectorShape,
  TTools extends ConnectorTools,
  TEvents extends ConnectorEventsParam = ConnectorEventsParam,
> = ConnectorFields &
  ShapeFields<S> &
  ConnectorMethods<S, TTools, TEvents> &
  ConnectorToolRefs<TTools> &
  ConnectorEventRefs<TEvents>;

/**
 * A catalog entry: its fields, health-check op log and builder methods and,
 * with a catalog bound, its tool references (`tools`). `backend` is
 * `undefined` for a connector that can't be mounted.
 */
export type Connector<
  TTools extends ConnectorTools = ConnectorTools,
  TEvents extends ConnectorEventsParam = ConnectorEventsParam,
> = ConnectorOf<"any", TTools, TEvents>;

/** A connector written with `backend`: one a step can mount. */
export type BackendConnector<
  TTools extends ConnectorTools = ConnectorTools,
  TEvents extends ConnectorEventsParam = ConnectorEventsParam,
> = ConnectorOf<"backend", TTools, TEvents>;

/** A connector without a `backend`: library code only. */
export type LibraryConnector<
  TEvents extends ConnectorEventsParam = ConnectorEventsParam,
> = ConnectorOf<"library", undefined, TEvents>;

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
  readonly events?: ConnectorEvents;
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
 * Defines a connector with a `backend` and a tool catalog (from
 * `scarn mcp pull`): a step mounts it under `connectors`, and its `tools`
 * holds one reference per catalog tool (`connector.tools.<tool>.step()`
 * makes a tool step; a code step's `context.connectors` gets typed calls).
 *
 * @example
 * ```ts
 * import { defineConnector, Mcp } from "@scarn/sdk/connectors";
 * import trackerTools from "./tracker.tools";
 *
 * export const tracker = defineConnector({
 *   id: "tracker",
 *   label: "Tracker",
 *   description: "Read and file tickets in the internal tracker.",
 *   backend: Mcp.remote("https://mcp.internal.example/tracker"),
 *   tools: trackerTools,
 * });
 * ```
 *
 * @throws {AuthoringError} `CONNECTOR_INVALID`, listing every problem: an
 * invalid `id` or empty `label`, a template naming something that isn't an
 * option or field, an option and field sharing a name, a default that isn't
 * a choice, an invalid backend or one that can't be used with `auth`,
 * `healthChecks` on an `Http.api` backend, or `server` (the old name for
 * `backend`). The returned handle's builder methods throw
 * `CONNECTOR_CHECK_UNKNOWN`, `CONNECTOR_CHECK_DUPLICATE`,
 * `CONNECTOR_CHECK_INVALID` and `CONNECTOR_CATALOG_INVALID`.
 */
export function defineConnector<
  TTools extends Record<string, McpTool>,
  const TEvents extends ConnectorEventsParam = undefined,
>(
  config: DefineConnectorConfig<TTools> & {
    readonly backend: ConnectorBackend;
    readonly tools: McpToolCatalog<TTools>;
    readonly events?: TEvents;
  },
): BackendConnector<TTools, TEvents>;
/**
 * Defines a connector: a service Scarn knows, with what serves it
 * (`backend`), how it signs in (`auth`) and its health checks. Returns an
 * immutable handle a step mounts under `connectors`, keyed by the name the
 * step runs it under. It is the only way to give a step an MCP server.
 *
 * @example
 * ```ts
 * import { Auth, defineConnector, Mcp } from "@scarn/sdk/connectors";
 *
 * export const tracker = defineConnector({
 *   id: "tracker",
 *   label: "Tracker",
 *   description: "Read and file tickets in the internal tracker.",
 *   backend: Mcp.remote("https://mcp.internal.example/tracker"),
 *   auth: {
 *     token: Auth.apiKey({
 *       label: "API token",
 *       fields: { token: { label: "Token", env: "TRACKER_TOKEN" } },
 *       headers: { Authorization: "Bearer {token}" },
 *     }),
 *   },
 *   healthChecks: { whoami: { tool: "whoami" } },
 * });
 * ```
 *
 * @throws {AuthoringError} `CONNECTOR_INVALID`, listing every problem: an
 * invalid `id` or empty `label`, a template naming something that isn't an
 * option or field, an option and field sharing a name, a default that isn't
 * a choice, an invalid backend or one that can't be used with `auth`,
 * `healthChecks` on an `Http.api` backend, or `server` (the old name for
 * `backend`). The returned handle's builder methods throw
 * `CONNECTOR_CHECK_UNKNOWN`, `CONNECTOR_CHECK_DUPLICATE`,
 * `CONNECTOR_CHECK_INVALID` and `CONNECTOR_CATALOG_INVALID`.
 */
export function defineConnector<
  const TEvents extends ConnectorEventsParam = undefined,
>(
  config: DefineConnectorConfig & {
    readonly backend: ConnectorBackend;
    readonly tools?: undefined;
    readonly events?: TEvents;
  },
): BackendConnector<undefined, TEvents>;
/**
 * Defines a connector without a `backend`: one library code uses (its
 * `auth` and `options`), which a step can't mount.
 *
 * @example
 * ```ts
 * import { Auth, defineConnector } from "@scarn/sdk/connectors";
 *
 * export const vendor = defineConnector({
 *   id: "vendor",
 *   label: "Vendor",
 *   description: "The vendor's REST API, called from library code.",
 *   auth: {
 *     key: Auth.apiKey({
 *       label: "API key",
 *       fields: { key: { label: "Key", env: "VENDOR_KEY" } },
 *       headers: { "X-Api-Key": "{key}" },
 *     }),
 *   },
 * });
 * ```
 *
 * @throws {AuthoringError} `CONNECTOR_INVALID`, listing every problem: an
 * invalid `id` or empty `label`, a template naming something that isn't an
 * option or field, an option and field sharing a name, a default that isn't
 * a choice, `tools` without a `backend`, or `server` (the old name for
 * `backend`). The returned handle's `withTools` throws
 * `CONNECTOR_TOOLS_NO_BACKEND`.
 */
export function defineConnector<
  const TEvents extends ConnectorEventsParam = undefined,
>(
  config: DefineConnectorConfig & {
    readonly backend?: undefined;
    readonly events?: TEvents;
  },
): LibraryConnector<TEvents>;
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
    ...(config.events === undefined
      ? {}
      : { events: Object.freeze({ ...config.events }) }),
    ...(config.apiHosts === undefined
      ? {}
      : { apiHosts: Object.freeze([...config.apiHosts]) }),
    ...(backend === undefined ? {} : { backend: deepFreeze(backend) }),
    ...(healthChecks === undefined
      ? {}
      : { healthChecks: deepFreeze(healthChecks) }),
    overrides: Object.freeze([]),
  };
  return createHandle(CONNECTOR_KIND, state, config.tools) as Connector;
}
