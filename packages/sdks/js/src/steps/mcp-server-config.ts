import type { z } from "zod";
import { ENV_VAR_NAME_PATTERN, isReservedEnvVarName } from "../env-vars";
import { AuthoringError } from "../pipelines/errors";
import {
  collectEnvPlaceholderNames,
  mcpConnectionAuthCopySchema,
  mcpLocalFieldsCopySchema,
  mcpRefFieldsCopySchema,
  mcpRemoteFieldsCopySchema,
} from "./mcp-server-fields";

/**
 * The OpenCode server a connector's MCP backend compiles to (internal to the
 * SDK): which server it is (`type` + `name`) and, for `local`/`remote`, how
 * OpenCode launches it. `compile-connectors.ts` turns it into the wire
 * `opencodeMcpJson` entry. A `ref` may set `disabled`; for `local` and
 * `remote` it is not authored. The server checks the entry's format at push
 * (placeholder-only `environment` and `headers`, `{basic:…}` placement, and
 * what `auth` excludes); this module checks only what the builders take.
 */

const ownedFields = { type: true, disabled: true } as const;

const refFieldsSchema = mcpRefFieldsCopySchema.omit({
  type: true,
  name: true,
});
const localFieldsSchema = mcpLocalFieldsCopySchema.omit(ownedFields);
const remoteFieldsSchema = mcpRemoteFieldsCopySchema
  .omit(ownedFields)
  .extend({ auth: mcpConnectionAuthCopySchema.optional() });

const backendFieldSchemas = {
  remote: mcpRemoteFieldsCopySchema.omit({
    ...ownedFields,
    headers: true,
    oauth: true,
  }),
  local: localFieldsSchema.omit({ environment: true }),
  ref: mcpRefFieldsCopySchema.omit({
    type: true,
    name: true,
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
 * parsed. Throws, prefixed with `label`, on an invalid field or a
 * placeholder naming an invalid or reserved variable.
 */
export function parseMcpServer(
  label: string,
  config: McpServerConfig,
): McpServerDefinition {
  const { name } = config;
  let definition: McpServerDefinition;
  switch (config.type) {
    case "ref":
      definition = {
        type: "ref",
        name,
        server: parseFields(label, refFieldsSchema, config),
      };
      break;
    case "local":
      definition = {
        type: "local",
        name,
        server: parseFields(label, localFieldsSchema, config),
      };
      break;
    case "remote":
      definition = {
        type: "remote",
        name,
        server: parseFields(label, remoteFieldsSchema, config),
      };
      break;
  }
  assertPlaceholderNames(label, definition);
  return definition;
}
