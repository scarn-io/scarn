/**
 * `defineConnector`: one entry of the connector catalog (ADR 0035). A
 * connector is a service Scarn knows: its id, label, sign-in methods, its
 * connector options and, when the service has one, its MCP server and tool
 * catalog. A connector with an MCP server carries a ready-made `defineMcp`
 * handle (`connector.mcp`) with the catalog bound and, when it signs in,
 * `auth: { connection: id }`.
 *
 * Templates (`{name}`) in the server URL may name only options; header
 * templates may name options and the method's fields. Option choices are a
 * fixed list, so every URL a connector can reach is known in code.
 */
import { ENV_VAR_NAME_PATTERN } from "../env-vars";
import { normalizeMcpResourceUrl } from "../managed-connections";
import type { McpTool, McpToolCatalog } from "../definitions/mcp-tools/catalog";
import { defineMcp, type McpHandle } from "../definitions/steps/define-mcp";
import {
  httpConnectorServerProblems,
  type HttpConnectorServer,
} from "./http-connector";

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

type SignInMethodBase = {
  readonly label?: string;
  /**
   * `false` keeps a method in the catalog without offering it: the web app
   * and API don't list it and it can't be connected. Default `true`.
   */
  readonly offered?: boolean;
};

export type OAuthSignInMethod = SignInMethodBase & { readonly type: "oauth" };

export type ApiKeySignInMethod = SignInMethodBase & {
  readonly type: "apiKey";
  readonly label: string;
  readonly fields: Readonly<Record<string, ApiKeyField>>;
  /** Header name → template over the method's fields and the connector's options. */
  readonly headers: Readonly<Record<string, string>>;
};

export type NoneSignInMethod = SignInMethodBase & { readonly type: "none" };

export type SignInMethod =
  OAuthSignInMethod | ApiKeySignInMethod | NoneSignInMethod;

export type SignInMethodType = SignInMethod["type"];

/**
 * A remote server URL (may use `{option}` templates), a local command,
 * which can't use a connection and is "Set on each machine", or a REST API
 * the relay serves as MCP from its operations (`http`, plan decision 15).
 */
export type ConnectorServer =
  | { readonly type: "remote"; readonly url: string }
  | { readonly type: "local"; readonly command: readonly string[] }
  | HttpConnectorServer;

type ConnectorConfigBase = {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly options?: Readonly<Record<string, ConnectorOption>>;
  /** Keyed by method id; the first listed is the one the connect dialog suggests. */
  readonly methods: Readonly<Record<string, SignInMethod>>;
  /**
   * The host names of the service's own REST API (e.g. `api.github.com`).
   * A custom HTTP connection to one of them is pointed at this connector.
   */
  readonly apiHosts?: readonly string[];
};

export type DefineConnectorConfig<
  TTools extends Record<string, McpTool> = Record<string, McpTool>,
> = ConnectorConfigBase &
  (
    | { readonly server?: undefined; readonly tools?: undefined }
    | {
        readonly server: ConnectorServer;
        readonly tools: McpToolCatalog<TTools>;
      }
  );

/** A catalog entry. `mcp` is its handle when it has an MCP server. */
export type Connector = ConnectorConfigBase & {
  readonly options: Readonly<Record<string, ConnectorOption>>;
  readonly server: ConnectorServer | undefined;
  readonly tools: McpToolCatalog | undefined;
  readonly mcp: McpHandle<never> | undefined;
};

/** A connector with an MCP server, and its handle with the catalog bound. */
export type McpConnector<
  TTools extends Record<string, McpTool> = Record<string, McpTool>,
> = Connector & {
  readonly server: ConnectorServer;
  readonly tools: McpToolCatalog<TTools>;
  readonly mcp: McpHandle<never, TTools>;
};

const CONNECTOR_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const TEMPLATE_NAME_PATTERN = /\{([^{}]*)\}/gu;
const TEMPLATE_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/u;

/** The `{name}` placeholders in a template, in order. */
export function connectorTemplateNames(template: string): string[] {
  return [...template.matchAll(TEMPLATE_NAME_PATTERN)].map(
    (match) => match[1] ?? "",
  );
}

/** `template` with each `{name}` replaced from `values`; throws on a missing one. */
export function fillConnectorTemplate(
  template: string,
  values: Readonly<Record<string, string>>,
): string {
  return template.replace(TEMPLATE_NAME_PATTERN, (_, name: string) => {
    const value = values[name];
    if (value === undefined) {
      throw new Error(`template "${template}" needs a value for {${name}}`);
    }
    return value;
  });
}

/** Every problem with a connector config; empty when it is valid. */
export function connectorConfigProblems(
  config: ConnectorConfigBase & {
    readonly server?: ConnectorServer | undefined;
    readonly tools?: McpToolCatalog | undefined;
  },
): string[] {
  const problems: string[] = [];
  const options = config.options ?? {};
  const optionNames = new Set(Object.keys(options));
  const envNames = new Map<string, string>();
  const claimEnv = (env: string, owner: string) => {
    if (!ENV_VAR_NAME_PATTERN.test(env)) {
      problems.push(`${owner}: env "${env}" is not a valid variable name`);
    }
    const other = envNames.get(env);
    if (other !== undefined && !other.startsWith("methods.")) {
      problems.push(`${owner}: env "${env}" is also used by ${other}`);
    }
    envNames.set(env, owner);
  };

  if (!CONNECTOR_ID_PATTERN.test(config.id) || config.id.length > 63) {
    problems.push("id must be lowercase kebab-case, at most 63 characters");
  }
  if (config.label.trim() === "") problems.push("label must not be empty");

  for (const [name, option] of Object.entries(options)) {
    const at = `options.${name}`;
    if (!TEMPLATE_KEY_PATTERN.test(name)) {
      problems.push(`${at}: name must be letters, digits and underscores`);
    }
    if (Object.keys(option.choices).length === 0) {
      problems.push(`${at}: needs at least one choice`);
    }
    if (!Object.hasOwn(option.choices, option.default)) {
      problems.push(`${at}: default "${option.default}" is not a choice`);
    }
    if (option.env !== undefined) claimEnv(option.env, at);
  }

  const methods = Object.entries(config.methods);
  if (methods.length === 0) problems.push("methods must list at least one");
  if (!methods.some(([, method]) => method.offered !== false)) {
    problems.push("methods must offer at least one");
  }
  const server = config.server;
  for (const [id, method] of methods) {
    const at = `methods.${id}`;
    if (!TEMPLATE_KEY_PATTERN.test(id)) {
      problems.push(`${at}: id must be letters, digits and underscores`);
    }
    if (method.type === "none") {
      if (server?.type === "remote") {
        problems.push(
          `${at}: a remote server must sign in; use oauth or apiKey`,
        );
      }
      continue;
    }
    if (server?.type === "local") {
      problems.push(
        `${at}: a local server can't use a connection; list only "none"`,
      );
    }
    if (method.type === "oauth") continue;
    const fields = Object.entries(method.fields);
    if (fields.length === 0) problems.push(`${at}: needs at least one field`);
    const methodEnvs = new Set<string>();
    for (const [name, field] of fields) {
      if (!TEMPLATE_KEY_PATTERN.test(name)) {
        problems.push(
          `${at}.fields.${name}: name must be letters, digits and underscores`,
        );
      }
      if (optionNames.has(name)) {
        problems.push(
          `${at}.fields.${name}: shares its name with option "${name}"`,
        );
      }
      if (methodEnvs.has(field.env)) {
        problems.push(`${at}.fields.${name}: env "${field.env}" is repeated`);
      }
      methodEnvs.add(field.env);
      claimEnv(field.env, `${at}.fields.${name}`);
    }
    if (Object.keys(method.headers).length === 0) {
      problems.push(`${at}: needs at least one header`);
    }
    const fieldNames = new Set(Object.keys(method.fields));
    const used = new Set<string>();
    for (const [header, template] of Object.entries(method.headers)) {
      for (const name of connectorTemplateNames(template)) {
        used.add(name);
        if (!fieldNames.has(name) && !optionNames.has(name)) {
          problems.push(
            `${at}.headers.${header}: {${name}} is not a field or option`,
          );
        }
      }
    }
    for (const name of fieldNames) {
      if (!used.has(name)) {
        problems.push(`${at}.fields.${name}: no header uses it`);
      }
    }
  }

  if (server === undefined) {
    if (config.tools !== undefined) {
      problems.push("tools need a server");
    }
  } else if (server.type === "local") {
    if (server.command.length === 0) {
      problems.push("server.command must not be empty");
    }
  } else {
    const field = server.type === "remote" ? "url" : "baseUrl";
    for (const name of connectorTemplateNames(
      connectorServerTemplate(server),
    )) {
      if (!optionNames.has(name)) {
        problems.push(`server.${field}: {${name}} is not an option`);
      }
    }
    const urls = connectorServerUrls({ options, server });
    if (server.type === "http") {
      problems.push(
        ...httpConnectorServerProblems({
          server,
          methods: config.methods,
          baseUrls: urls,
        }),
      );
    }
    for (const url of urls) {
      if (server.type === "remote" && normalizeMcpResourceUrl(url) === null) {
        problems.push(
          `server.url: "${url}" must be an absolute http(s) URL with no query string, fragment or credentials`,
        );
      }
    }
  }
  if (server !== undefined && config.tools === undefined) {
    problems.push("a connector with a server needs its tool catalog");
  }
  return problems;
}

/** The default choice of each option. */
export function defaultConnectorChoices(
  connector: Pick<Connector, "options">,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(connector.options).map(([name, option]) => [
      name,
      option.default,
    ]),
  );
}

/** The URL template of a remote server, or an http server's `baseUrl`. */
function connectorServerTemplate(
  server: Exclude<ConnectorServer, { type: "local" }>,
): string {
  return server.type === "remote" ? server.url : server.baseUrl;
}

/**
 * The remote server URL, or an http server's base URL, for `choices` (each
 * missing option takes its default), or `undefined` for a connector without
 * either. Throws on a choice the option doesn't list.
 */
export function resolveConnectorUrl(
  connector: Pick<Connector, "id" | "options" | "server">,
  choices: Readonly<Record<string, string>> = {},
): string | undefined {
  const server = connector.server;
  if (server === undefined || server.type === "local") return undefined;
  const values = defaultConnectorChoices(connector);
  for (const [name, choice] of Object.entries(choices)) {
    const option = connector.options[name];
    if (option === undefined) {
      throw new Error(`connector "${connector.id}" has no option "${name}"`);
    }
    if (!Object.hasOwn(option.choices, choice)) {
      throw new Error(
        `connector "${connector.id}" option "${name}" has no choice "${choice}"`,
      );
    }
    values[name] = choice;
  }
  return fillConnectorTemplate(connectorServerTemplate(server), values);
}

/**
 * Every URL the remote server (or an http server's base URL) can resolve
 * to, one per combination of the options it uses.
 */
export function connectorServerUrls(
  connector: Pick<Connector, "options" | "server">,
): string[] {
  const server = connector.server;
  if (server === undefined || server.type === "local") return [];
  const template = connectorServerTemplate(server);
  let combinations: Record<string, string>[] = [{}];
  for (const name of new Set(connectorTemplateNames(template))) {
    const choices = Object.keys(connector.options[name]?.choices ?? {});
    combinations = combinations.flatMap((values) =>
      choices.map((choice) => ({ ...values, [name]: choice })),
    );
  }
  return combinations.map((values) => fillConnectorTemplate(template, values));
}

/** The methods the web app and API offer, in catalog order. */
export function offeredSignInMethods(
  connector: Pick<Connector, "methods">,
): [id: string, method: SignInMethod][] {
  return Object.entries(connector.methods).filter(
    ([, method]) => method.offered !== false,
  );
}

/** True when the connector signs in with a connection (any method but `none`). */
export function connectorSignsIn(
  connector: Pick<Connector, "methods">,
): boolean {
  return Object.values(connector.methods).some(
    (method) => method.type !== "none",
  );
}

/** A local server can't use a connection: each machine sets it up itself. */
export function isSetOnEachMachine(
  connector: Pick<Connector, "server">,
): boolean {
  return connector.server?.type === "local";
}

function connectorHandle(
  config: ConnectorConfigBase & { readonly server: ConnectorServer },
  tools: McpToolCatalog,
): McpHandle<never> {
  if (config.server.type === "local") {
    return defineMcp({
      type: "local",
      name: config.id,
      command: [...config.server.command],
    }).withTools(tools);
  }
  const url = resolveConnectorUrl({
    id: config.id,
    options: config.options ?? {},
    server: config.server,
  });
  if (url === undefined)
    throw new Error("unreachable: a remote or http server has a URL");
  return defineMcp({
    type: "remote",
    name: config.id,
    url,
    ...(connectorSignsIn(config) ? { auth: { connection: config.id } } : {}),
  }).withTools(tools);
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/**
 * Defines a catalog connector. Throws when a template names something that
 * isn't an option or field, an option and field share a name, a default
 * isn't a choice, or a server comes without a tool catalog.
 */
export function defineConnector<TTools extends Record<string, McpTool>>(
  config: DefineConnectorConfig<TTools> & { readonly server: ConnectorServer },
): McpConnector<TTools>;
export function defineConnector(
  config: DefineConnectorConfig & { readonly server?: undefined },
): Connector;
export function defineConnector(config: DefineConnectorConfig): Connector {
  const problems = connectorConfigProblems(config);
  if (problems.length > 0) {
    throw new Error(`defineConnector "${config.id}": ${problems.join("; ")}`);
  }
  const options = structuredClone(config.options ?? {});
  const methods = structuredClone(config.methods);
  const server =
    config.server === undefined ? undefined : structuredClone(config.server);
  const mcp =
    config.server === undefined
      ? undefined
      : connectorHandle(config, config.tools);
  return Object.freeze({
    id: config.id,
    label: config.label,
    description: config.description,
    options: deepFreeze(options),
    methods: deepFreeze(methods),
    ...(config.apiHosts === undefined
      ? {}
      : { apiHosts: Object.freeze([...config.apiHosts]) }),
    server: server === undefined ? undefined : deepFreeze(server),
    tools: config.tools,
    mcp,
  });
}
