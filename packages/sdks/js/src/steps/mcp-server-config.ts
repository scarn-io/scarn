import type { z } from "zod";
import { ENV_VAR_NAME_PATTERN, isReservedEnvVarName } from "../env-vars";
import {
  basicPlaceholderIssues,
  collectEnvPlaceholderNames,
  isEnvPlaceholderValue,
  mcpConnectionAuthSchema,
  openCodeMcpLocalConfigSchema,
  openCodeMcpRefConfigSchema,
  openCodeMcpRemoteConfigSchema,
  refConnectionAuthIssues,
  remoteConnectionAuthIssues,
} from "../opencode-mcp";
import { AuthoringError } from "../pipelines/errors";

/**
 * The OpenCode server a connector's MCP backend compiles to (internal to the
 * SDK): which server it is (`type` + `name`) and, for `local`/`remote`, how
 * OpenCode launches it. `compile-connectors.ts` turns it into the wire
 * `opencodeMcpJson` entry. A `ref` may set `disabled`; for `local` and
 * `remote` it is not authored.
 */

const ownedFields = { type: true, disabled: true } as const;

const refFieldsSchema = openCodeMcpRefConfigSchema.omit({
  type: true,
  name: true,
  workerVars: true,
});
const localFieldsSchema = openCodeMcpLocalConfigSchema.omit(ownedFields);
const remoteFieldsSchema = openCodeMcpRemoteConfigSchema
  .omit(ownedFields)
  .extend({ auth: mcpConnectionAuthSchema.optional() });

const backendFieldSchemas = {
  remote: openCodeMcpRemoteConfigSchema.omit({
    ...ownedFields,
    headers: true,
    oauth: true,
  }),
  local: localFieldsSchema.omit({ environment: true }),
  ref: openCodeMcpRefConfigSchema.omit({
    type: true,
    name: true,
    workerVars: true,
    auth: true,
  }),
};

/**
 * Problems with a connector backend's OpenCode fields, as `.path: message`
 * (or `: message` for the whole backend), to follow where it is written.
 * `fields` leaves out what the connector checks itself: the backend's type,
 * a ref's `name`, `headers` and `environment`. A ref may set `disabled`.
 */
export function mcpBackendFieldProblems(
  type: McpServerType,
  fields: Readonly<Record<string, unknown>>,
): string[] {
  const parsed = backendFieldSchemas[type].safeParse(fields);
  if (parsed.success) return [];
  return parsed.error.issues.map((issue) =>
    issue.path.length > 0
      ? `.${issue.path.map(String).join(".")}: ${issue.message}`
      : `: ${issue.message}`,
  );
}

/** The shared OpenCode fields a `ref` applies on top of the repo's definition. */
export type McpRefServerFields = z.output<typeof refFieldsSchema>;
/** A `local` server: `command`, `cwd?`, `environment?` and the shared fields. */
export type McpLocalServerFields = z.output<typeof localFieldsSchema>;
/**
 * A `remote` server: `url`, `headers?`, `oauth?`, `auth?` and the shared
 * fields.
 */
export type McpRemoteServerFields = z.output<typeof remoteFieldsSchema>;

export type McpServerType = "ref" | "local" | "remote";

/**
 * A compiled MCP server. For `ref`, `name` is the server's name in the repo's
 * MCP config. For `local`/`remote`, `name` is the connector's id; the step's
 * `connectors` key names it at runtime.
 */
export type McpServerDefinition =
  | {
      readonly type: "ref";
      readonly name: string;
      readonly server: Readonly<McpRefServerFields>;
    }
  | {
      readonly type: "local";
      readonly name: string;
      readonly server: Readonly<McpLocalServerFields>;
    }
  | {
      readonly type: "remote";
      readonly name: string;
      readonly server: Readonly<McpRemoteServerFields>;
    };

export type McpServerConfig =
  | ({ type: "ref"; name: string } & z.input<typeof refFieldsSchema>)
  | ({ type: "local"; name: string } & z.input<typeof localFieldsSchema>)
  | ({ type: "remote"; name: string } & z.input<typeof remoteFieldsSchema>);

const commonConfigKeys = new Set(["type", "name"]);

function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) =>
      issue.path.length > 0
        ? `${issue.path.map(String).join(".")}: ${issue.message}`
        : issue.message,
    )
    .join("; ");
}

function parseFields<T>(
  label: string,
  schema: z.ZodType<T>,
  config: McpServerConfig,
): T {
  const fields = Object.fromEntries(
    Object.entries(config).filter(([key]) => !commonConfigKeys.has(key)),
  );
  const parsed = schema.safeParse(fields);
  if (!parsed.success) {
    throw new AuthoringError(
      "CONNECTOR_SERVER_INVALID",
      `${label}: ${formatIssues(parsed.error)}`,
    );
  }
  return parsed.data;
}

function assertConnectionAuth(
  label: string,
  issues: readonly { path: string; message: string }[],
): void {
  if (issues.length === 0) return;
  throw new AuthoringError(
    "CONNECTOR_AUTH_INVALID",
    `${label}: ${issues.map((issue) => `${issue.path}: ${issue.message}`).join("; ")}`,
  );
}

/**
 * Checks a `remote` config's `auth` before its fields are parsed, so a
 * `workerVars` beside `auth` gets a specific message rather than
 * "unrecognized key". An invalid `auth` is left to the parse.
 */
function assertRemoteConnectionAuth(
  label: string,
  config: Extract<McpServerConfig, { type: "remote" }>,
): void {
  const auth = mcpConnectionAuthSchema.safeParse(config.auth);
  if (!auth.success) return;
  assertConnectionAuth(
    label,
    remoteConnectionAuthIssues({ ...config, auth: auth.data }),
  );
}

function assertPlaceholders(
  label: string,
  field: "environment" | "headers",
  values: Readonly<Record<string, string>> | undefined,
): void {
  for (const [key, value] of Object.entries(values ?? {})) {
    if (isEnvPlaceholderValue(value)) continue;
    const forms =
      field === "headers"
        ? "{env:VAR} or {basic:USER_VAR:PASS_VAR}"
        : "{env:VAR}";
    throw new AuthoringError(
      "CONNECTOR_SECRET_PLAINTEXT",
      `${label}: ${field}.${key} must be written as ${forms}; a literal ${field} value would be stored in plaintext.`,
    );
  }
}

function assertPlaceholderNames(
  label: string,
  definition: McpServerDefinition,
): void {
  if (definition.type === "ref") return;
  for (const variable of collectEnvPlaceholderNames(definition.server)) {
    if (!ENV_VAR_NAME_PATTERN.test(variable)) {
      throw new AuthoringError(
        "CONNECTOR_VAR_NAME_INVALID",
        `${label}: {env:${variable}} must name a variable matching ${String(ENV_VAR_NAME_PATTERN)}.`,
      );
    }
    if (isReservedEnvVarName(variable)) {
      throw new AuthoringError(
        "CONNECTOR_VAR_NAME_RESERVED",
        `${label}: {env:${variable}} reads a variable reserved for Scarn.`,
      );
    }
  }
}

/**
 * Validates a compiled server config and returns it with its OpenCode fields
 * parsed. Throws, prefixed with `label`, on an invalid field, a literal
 * (non-`{env:VAR}`) `environment` or `headers` value, a placeholder naming
 * an invalid or reserved variable, or an `auth` the server can't carry (see
 * `remoteConnectionAuthIssues`).
 */
export function parseMcpServer(
  label: string,
  config: McpServerConfig,
): McpServerDefinition {
  const { name } = config;
  let definition: McpServerDefinition;
  switch (config.type) {
    case "ref": {
      const server = parseFields(label, refFieldsSchema, config);
      assertConnectionAuth(label, refConnectionAuthIssues(server));
      definition = { type: "ref", name, server };
      break;
    }
    case "local": {
      const server = parseFields(label, localFieldsSchema, config);
      assertPlaceholders(label, "environment", server.environment);
      definition = { type: "local", name, server };
      break;
    }
    case "remote": {
      assertRemoteConnectionAuth(label, config);
      const server = parseFields(label, remoteFieldsSchema, config);
      assertPlaceholders(label, "headers", server.headers);
      definition = { type: "remote", name, server };
      break;
    }
  }
  assertConnectionAuth(
    label,
    basicPlaceholderIssues({ ...definition.server, type: definition.type }),
  );
  assertPlaceholderNames(label, definition);
  return definition;
}
