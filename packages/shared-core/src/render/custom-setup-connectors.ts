/**
 * Code for a step's MCP servers: each stored server as the `defineConnector`
 * call that compiles back to it, with its `{env:NAME}` placeholders and
 * `workerVars` turned into inline `Env.*` values (plan decision 11 in
 * reverse). A server a connector can't express (an undeclared or unused
 * variable, a variable named differently from what a connector would name
 * it, a literal header) renders to code that doesn't reproduce it, which the
 * renderer's round-trip check turns into a `RenderError`.
 */
import { currentCatalogConnectorId } from "../connections/catalog-connector-ids";
import { isSecretLookingEnvName } from "@scarn/sdk/steps";
import { managedConnectionNameSchema } from "../connections/managed-connections";
import { call, json, member, object, ref, type Expr } from "./code-ir";
import {
  fail,
  SDK,
  sdk,
  type EnvVarWire,
  type McpServerWire,
} from "./custom-setup-model";
import { envEntry } from "./custom-setup-values";

export const CONNECTORS_MODULE = `${SDK}/connectors`;

const connectors = (name: "Auth" | "defineConnector" | "Mcp"): Expr =>
  ref(CONNECTORS_MODULE, name);

const PLACEHOLDER = /^\{env:([^}]+)\}$/u;
const BASIC = /^Basic \{basic:([^:}]+):([^}]+)\}$/u;
const CREDENTIAL_HEADER = /AUTHORIZATION|COOKIE/iu;
const BACKEND_FIELDS = new Set([
  "type",
  "name",
  "url",
  "command",
  "headers",
  "environment",
  "auth",
  "workerVars",
]);

type Vars = ReadonlyMap<string, EnvVarWire>;

function varOf(key: string, vars: Vars, name: string): EnvVarWire {
  const spec = vars.get(name);
  if (spec === undefined) {
    return fail(
      key,
      `its MCP server reads {env:${name}} without declaring it, which a connector can't express.`,
    );
  }
  return spec;
}

/** A header's `Env.value`, `Env.inherit` (always with `from`) or `Env.secret`. */
function headerPart(spec: EnvVarWire): Expr {
  switch (spec.source) {
    case "value":
      return call(
        member(sdk("Env"), "value"),
        json({
          value: spec.value ?? "",
          ...(spec.secret === true ? { secret: true } : {}),
          unsafeAllowStatic: true,
        }),
      );
    case "inherit":
      return call(
        member(sdk("Env"), "inherit"),
        json({
          from: spec.from ?? spec.name,
          ...(spec.secret === true ? { secret: true } : {}),
          ...(spec.optional === true ? { optional: true } : {}),
          ...(spec.default !== undefined ? { default: spec.default } : {}),
        }),
      );
    case "secret":
      return envEntry(spec, undefined);
  }
}

function headerLiteral(header: string, value: string): Expr {
  const secretLooking =
    isSecretLookingEnvName(header) || CREDENTIAL_HEADER.test(header);
  return secretLooking
    ? call(
        member(sdk("Env"), "value"),
        json({ value, unsafeAllowStatic: true }),
      )
    : json(value);
}

function headerExpr(
  key: string,
  header: string,
  value: string,
  vars: Vars,
): Expr {
  const basic = BASIC.exec(value);
  if (basic !== null) {
    return call(
      member(sdk("Env"), "basic"),
      headerPart(varOf(key, vars, basic[1] ?? "")),
      headerPart(varOf(key, vars, basic[2] ?? "")),
    );
  }
  const strings: string[] = [];
  const values: Expr[] = [];
  let text = "";
  for (const piece of value.split(/(\{env:[^}]+\})/u)) {
    const name = PLACEHOLDER.exec(piece)?.[1];
    const spec = name === undefined ? undefined : varOf(key, vars, name);
    if (spec === undefined || spec.source === "value") {
      text += spec?.value ?? piece;
    } else {
      strings.push(text);
      values.push(headerPart(spec));
      text = "";
    }
  }
  strings.push(text);
  const [only] = values;
  if (only === undefined) return headerLiteral(header, text);
  if (values.length === 1 && strings.every((text) => text === "")) {
    return only;
  }
  return call(member(sdk("Env"), "template"), json(strings), ...values);
}

function recordExpr<T>(
  record: Record<string, T>,
  entry: (name: string, value: T) => Expr,
): Expr {
  return object(
    Object.fromEntries(
      Object.entries(record).map(([name, value]) => [name, entry(name, value)]),
    ),
  );
}

function optionsArgs(
  server: McpServerWire,
  extra: Record<string, Expr | undefined> = {},
): Expr[] {
  const entries: Record<string, Expr | undefined> = { ...extra };
  for (const [field, value] of Object.entries(server)) {
    if (!BACKEND_FIELDS.has(field)) entries[field] = json(value);
  }
  return Object.values(entries).some((entry) => entry !== undefined)
    ? [object(entries)]
    : [];
}

function backendExpr(key: string, server: McpServerWire, vars: Vars): Expr {
  const { environment, headers } = server as {
    environment?: Record<string, unknown>;
    headers?: Record<string, unknown>;
  };
  switch (server.type) {
    case "ref":
      return call(
        member(connectors("Mcp"), "ref"),
        json(server.name ?? key),
        ...optionsArgs(server),
      );
    case "local":
      return call(
        member(connectors("Mcp"), "local"),
        json(server["command"]),
        ...optionsArgs(server, {
          environment:
            environment === undefined
              ? undefined
              : recordExpr(environment, (name, value) =>
                  typeof value === "string" &&
                  PLACEHOLDER.exec(value)?.[1] === name
                    ? envEntry(varOf(key, vars, name), undefined)
                    : json(value),
                ),
        }),
      );
    case "remote":
      return call(
        member(connectors("Mcp"), "remote"),
        json(server["url"]),
        ...optionsArgs(server, {
          headers:
            headers === undefined
              ? undefined
              : recordExpr(headers, (header, value) =>
                  typeof value === "string"
                    ? headerExpr(key, header, value, vars)
                    : json(value),
                ),
        }),
      );
  }
}

/**
 * The `defineConnector(...)` call for the server a step mounts under `key`.
 * A server signed in with a connection becomes a connector with that id and
 * `auth: { oauth: Auth.oauth() }`; any other takes `key` as its id, with
 * `-mcp` added when `key` is a catalog connector's (push reserves those).
 */
export function connectorExpr(
  key: string,
  server: McpServerWire,
  options: {
    readonly checks?: Record<string, Record<string, unknown>> | undefined;
    readonly tools?: Expr;
  } = {},
): Expr {
  const connection = (server["auth"] as { connection?: unknown } | undefined)
    ?.connection;
  const id =
    typeof connection === "string"
      ? connection
      : currentCatalogConnectorId(key) !== null
        ? `${key}-mcp`
        : key;
  if (!managedConnectionNameSchema.safeParse(id).success) {
    fail(
      key,
      `its MCP server can't become a connector: "${id}" isn't a valid connector id.`,
    );
  }
  const vars = new Map(
    (server.workerVars ?? []).map((spec) => [spec.name, spec] as const),
  );
  const { checks, tools } = options;
  return call(
    connectors("defineConnector"),
    object({
      id: json(id),
      label: json(id),
      description: json(`The ${key} MCP server.`),
      backend: backendExpr(key, server, vars),
      auth:
        typeof connection === "string"
          ? object({ oauth: call(member(connectors("Auth"), "oauth")) })
          : undefined,
      healthChecks:
        checks === undefined
          ? undefined
          : recordExpr(checks, (_name, check) => json(check)),
      tools,
    }),
  );
}
