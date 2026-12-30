/**
 * Definition-time checks for `defineConnector`: ids, options, sign-in
 * methods, health checks, and the `backend` with how it combines with `auth`
 * (plan decisions 8–10).
 */
import { isAutomationEvent } from "../automations/events";
import { ENV_VAR_NAME_PATTERN } from "../env-vars";
import { normalizeMcpResourceUrl } from "../managed-connections";
import type { McpToolCatalog } from "../steps/mcp-tool-catalog";
import { mcpCheckInputProblems } from "./connector-checks";
import {
  refConnectionAuthIssues,
  remoteConnectionAuthIssues,
} from "../steps/mcp-server-fields";
import { connectorBackendProblems, type ConnectorBackend } from "./backend";
import {
  connectorServerUrls,
  connectorTemplateNames,
  connectorUrlTemplate,
} from "./connector-urls";
import type {
  ConnectorAuth,
  ConnectorConfigBase,
  SignInMethod,
} from "./define-connector";
import { httpApiBackendProblems } from "./http-connector";

/** The only origin a `githubApp` method signs in. */
export const GITHUB_API_ORIGIN = "https://api.github.com";
const CONNECTOR_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const TEMPLATE_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/u;

/**
 * Problems with one sign-in method on its own, each prefixed with `at`:
 * the checks that don't need the connector's options or backend.
 */
export function signInMethodProblems(
  method: SignInMethod,
  at: string,
): string[] {
  const problems: string[] = [];
  if (method.type === "oauth") {
    if (method.scopes?.some((scope) => scope.trim() === "")) {
      problems.push(`${at}.scopes: a scope must not be empty`);
    }
    if (method.client !== undefined && method.client.id.trim() === "") {
      problems.push(`${at}.client.id must not be empty`);
    }
    return problems;
  }
  if (method.type === "githubApp") return problems;
  const fields = Object.entries(method.fields);
  if (fields.length === 0) problems.push(`${at}: needs at least one field`);
  const methodEnvs = new Set<string>();
  for (const [name, field] of fields) {
    if (!TEMPLATE_KEY_PATTERN.test(name)) {
      problems.push(
        `${at}.fields.${name}: name must be letters, digits and underscores`,
      );
    }
    if (!ENV_VAR_NAME_PATTERN.test(field.env)) {
      problems.push(
        `${at}.fields.${name}: env "${field.env}" is not a valid variable name`,
      );
    }
    if (methodEnvs.has(field.env)) {
      problems.push(`${at}.fields.${name}: env "${field.env}" is repeated`);
    }
    methodEnvs.add(field.env);
  }
  if (Object.keys(method.headers).length === 0) {
    problems.push(`${at}: needs at least one header`);
  }
  const used = new Set(
    Object.values(method.headers).flatMap(connectorTemplateNames),
  );
  for (const [name] of fields) {
    if (!used.has(name)) {
      problems.push(`${at}.fields.${name}: no header uses it`);
    }
  }
  return problems;
}

/**
 * Why `backend` can't be used with the connector's `auth` (plan decisions 8
 * and 9): a local backend takes no sign-in method, a ref takes no `apiKey`,
 * an http API signs in with `apiKey` only for now, and a remote backend with
 * `auth` takes no `headers` of its own: the connection supplies them.
 */
function backendAuthProblems(
  backend: ConnectorBackend,
  auth: ConnectorAuth,
  connectorId: string,
): string[] {
  const problems: string[] = [];
  const methods = Object.entries(auth);
  for (const [id, method] of methods) {
    if (backend.type === "mcp-local") {
      problems.push(
        `auth.${id}: an mcp-local backend can't use a connection; put its credentials in environment with Env.*`,
      );
    } else if (backend.type === "mcp-ref" && method.type === "apiKey") {
      problems.push(
        `auth.${id}: an mcp-ref backend can't use apiKey; the repo's MCP config holds its headers`,
      );
    }
  }
  if (methods.length === 0) return problems;
  const connection = { connection: connectorId };
  const issues =
    backend.type === "mcp-remote"
      ? remoteConnectionAuthIssues({
          url: backend.url,
          auth: connection,
          ...(Object.keys(backend.headers ?? {}).length > 0
            ? { headers: backend.headers }
            : {}),
        })
      : backend.type === "mcp-ref"
        ? refConnectionAuthIssues({ auth: connection })
        : [];
  for (const issue of issues) {
    if (issue.path === "url") continue;
    problems.push(
      issue.path === "headers"
        ? "backend.headers: must be absent when auth is set; the connection authenticates the server"
        : `backend.${issue.path}: ${issue.message}`,
    );
  }
  return problems;
}

export type ConnectorConfigInput = ConnectorConfigBase & {
  readonly backend?: ConnectorBackend | undefined;
  readonly tools?: McpToolCatalog | undefined;
};

/** Every problem with a connector config; empty when it is valid. */
export function connectorConfigProblems(
  config: ConnectorConfigInput,
): string[] {
  if ("server" in config) {
    return ["server is not supported; write backend: Mcp.* or Http.api(...)"];
  }
  const problems = [
    ...baseConfigProblems(config),
    ...eventProblems(config.events ?? {}),
    ...githubAppProblems(config),
  ];
  const backend = config.backend;
  if (backend === undefined) {
    if (config.tools !== undefined) problems.push("tools need a backend");
    return problems;
  }
  problems.push(...backendUrlProblems(config, backend));
  problems.push(...connectorBackendProblems(backend));
  problems.push(...backendAuthProblems(backend, config.auth ?? {}, config.id));
  if (config.healthChecks !== undefined && backend.type === "http-api") {
    problems.push("healthChecks need an MCP backend");
  }
  return [...new Set(problems)];
}

/** Each declared event must be an automation event. */
function eventProblems(events: Readonly<Record<string, string>>): string[] {
  return Object.entries(events).flatMap(([name, event]) =>
    isAutomationEvent(event)
      ? []
      : [`events.${name}: "${event}" is not an automation event`],
  );
}

/**
 * A `githubApp` method sends the project's installation token, so it must
 * be the connector's only method and sign in an `Http.api` backend whose
 * every base URL is on `https://api.github.com` (plan decision 3).
 */
function githubAppProblems(config: ConnectorConfigInput): string[] {
  const methods = Object.entries(config.auth ?? {});
  const githubApp = methods.filter(([, method]) => method.type === "githubApp");
  if (githubApp.length === 0) return [];
  const problems: string[] = [];
  for (const [id] of githubApp) {
    if (methods.length > 1) {
      problems.push(`auth.${id}: githubApp must be the only sign-in method`);
    }
    const backend = config.backend;
    if (backend?.type !== "http-api") {
      problems.push(
        `auth.${id}: githubApp signs in only an Http.api backend on ${GITHUB_API_ORIGIN}`,
      );
      continue;
    }
    const urls = connectorServerUrls({
      options: config.options ?? {},
      backend,
    });
    for (const url of urls) {
      if (urlOrigin(url) !== GITHUB_API_ORIGIN) {
        problems.push(
          `auth.${id}: githubApp signs in only ${GITHUB_API_ORIGIN}, not "${url}"`,
        );
      }
    }
  }
  return problems;
}

function urlOrigin(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** The backend's URL templates and every URL they fill to. */
function backendUrlProblems(
  config: ConnectorConfigInput,
  backend: ConnectorBackend,
): string[] {
  const template = connectorUrlTemplate({ backend });
  if (template === undefined) return [];
  const problems: string[] = [];
  const options = config.options ?? {};
  const field = backend.type === "http-api" ? "baseUrl" : "url";
  for (const name of connectorTemplateNames(template)) {
    if (!Object.hasOwn(options, name)) {
      problems.push(`backend.${field}: {${name}} is not an option`);
    }
  }
  const urls = connectorServerUrls({ options, backend });
  if (backend.type === "http-api") {
    problems.push(
      ...httpApiBackendProblems({
        backend,
        auth: config.auth ?? {},
        baseUrls: urls,
        at: "backend",
      }),
    );
  }
  for (const url of urls) {
    if (
      backend.type === "mcp-remote" &&
      normalizeMcpResourceUrl(url) === null
    ) {
      problems.push(
        `backend.url: "${url}" must be an absolute http(s) URL with no query string, fragment or credentials`,
      );
    }
  }
  return problems;
}

/** The id, label, options, sign-in methods and health checks. */
function baseConfigProblems(config: ConnectorConfigInput): string[] {
  const problems: string[] = [];
  for (const name of Object.keys(config.healthChecks ?? {})) {
    problems.push(...mcpCheckInputProblems(`healthChecks.${name}`, name));
  }
  const options = config.options ?? {};
  const optionNames = new Set(Object.keys(options));
  const envNames = new Map<string, string>();
  const claimEnv = (env: string, owner: string) => {
    const other = envNames.get(env);
    if (other !== undefined && !other.startsWith("auth.")) {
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
    if (option.env !== undefined) {
      if (!ENV_VAR_NAME_PATTERN.test(option.env)) {
        problems.push(
          `${at}: env "${option.env}" is not a valid variable name`,
        );
      }
      claimEnv(option.env, at);
    }
  }

  const methods = Object.entries(config.auth ?? {});
  if (config.auth !== undefined && methods.length === 0) {
    problems.push("auth must list at least one method, or be left out");
  }
  for (const [id, method] of methods) {
    const at = `auth.${id}`;
    if (!TEMPLATE_KEY_PATTERN.test(id)) {
      problems.push(`${at}: id must be letters, digits and underscores`);
    }
    problems.push(...signInMethodProblems(method, at));
    if (method.type !== "apiKey") continue;
    for (const [name, field] of Object.entries(method.fields)) {
      if (optionNames.has(name)) {
        problems.push(
          `${at}.fields.${name}: shares its name with option "${name}"`,
        );
      }
      claimEnv(field.env, `${at}.fields.${name}`);
    }
    const fieldNames = new Set(Object.keys(method.fields));
    for (const [header, template] of Object.entries(method.headers)) {
      for (const name of connectorTemplateNames(template)) {
        if (!fieldNames.has(name) && !optionNames.has(name)) {
          problems.push(
            `${at}.headers.${header}: {${name}} is not a field or option`,
          );
        }
      }
    }
  }
  return problems;
}
