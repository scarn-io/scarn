/**
 * The SDK's internal copy of the MCP server fields a connector backend
 * takes, and of the server-format rules its authoring checks report early
 * (it can't import shared-core, where the format lives). The server checks
 * the full format at push. `packages/shared-core/tests/steps/sdk-copies.test.ts`
 * runs each copy next to its original.
 */
import { z } from "zod";
import {
  managedConnectionNameSchema,
  normalizeMcpResourceUrl,
} from "../managed-connections";

const nonEmptyStringSchema = z.string().trim().min(1);

const mcpStringMapSchema = z.record(z.string(), z.string());

const positiveIntSchema = z.int().gt(0).max(Number.MAX_SAFE_INTEGER);

export const mcpTimeoutCopySchema = z
  .object({
    startup: positiveIntSchema.optional(),
    catalog: positiveIntSchema.optional(),
    execution: positiveIntSchema.optional(),
  })
  .strict();

export const mcpProtocolCopySchema = z.enum(["legacy", "auto", "2026-07-28"]);

export const mcpConnectionAuthCopySchema = z.strictObject({
  connection: managedConnectionNameSchema,
});

export type McpConnectionAuthCopy = z.infer<typeof mcpConnectionAuthCopySchema>;

const sharedServerFields = {
  disabled: z.boolean().optional(),
  codemode: z.boolean().optional(),
  timeout: mcpTimeoutCopySchema.optional(),
  protocol: mcpProtocolCopySchema.optional(),
};

export const mcpLocalFieldsCopySchema = z
  .object({
    type: z.literal("local"),
    command: z.array(nonEmptyStringSchema).min(1),
    cwd: z.string().optional(),
    environment: mcpStringMapSchema.optional(),
    ...sharedServerFields,
  })
  .strict();

const oauthSchema = z
  .object({
    client_id: z.string().optional(),
    client_secret: z.string().optional(),
    scope: z.string().optional(),
    callback_port: positiveIntSchema.optional(),
    redirect_uri: z.string().optional(),
    auth_server_metadata_url: z.string().optional(),
  })
  .strict();

export const mcpRemoteFieldsCopySchema = z
  .object({
    type: z.literal("remote"),
    url: z.string(),
    headers: mcpStringMapSchema.optional(),
    oauth: z.union([oauthSchema, z.literal(false)]).optional(),
    ...sharedServerFields,
  })
  .strict();

/** A `ref` entry without `workerVars`, which a connector backend never sets. */
export const mcpRefFieldsCopySchema = z
  .object({
    type: z.literal("ref"),
    name: nonEmptyStringSchema.optional(),
    auth: mcpConnectionAuthCopySchema.optional(),
    ...sharedServerFields,
  })
  .strict();

/** Why a `remote` entry can't carry its `auth`, or an empty list. */
export function remoteConnectionAuthIssues(entry: {
  url: string;
  auth?: McpConnectionAuthCopy | undefined;
  headers?: unknown;
  oauth?: unknown;
  workerVars?: unknown;
}): { path: string; message: string }[] {
  if (entry.auth === undefined) return [];
  const { connection } = entry.auth;
  const issues: { path: string; message: string }[] = [];
  if (normalizeMcpResourceUrl(entry.url) === null) {
    issues.push({
      path: "url",
      message: `must be an absolute http(s) URL with no query string, fragment or credentials when auth is set; the ${connection} connection authenticates the server`,
    });
  }
  for (const field of ["headers", "oauth", "workerVars"] as const) {
    if (entry[field] === undefined) continue;
    issues.push({
      path: field,
      message: `must be absent when auth is set; the ${connection} connection authenticates the server`,
    });
  }
  return issues;
}

/** Why a `ref` entry can't carry its `auth`, or an empty list. */
export function refConnectionAuthIssues(entry: {
  auth?: McpConnectionAuthCopy | undefined;
  workerVars?: unknown;
}): { path: string; message: string }[] {
  if (entry.auth === undefined || entry.workerVars === undefined) return [];
  return [
    {
      path: "workerVars",
      message: `must be absent when auth is set; the ${entry.auth.connection} connection authenticates the server`,
    },
  ];
}

const ENV_PLACEHOLDER_NAME_PATTERN = /\{env:([^}]+)\}/gu;
const BASIC_PLACEHOLDER_PATTERN = /\{basic:([^}:]*):([^}]*)\}/gu;

/** A JSON-like value that may hold `{env:VAR}` placeholders in its strings. */
export type PlaceholderSource =
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly PlaceholderSource[]
  | { readonly [key: string]: PlaceholderSource };

function visitStrings(
  value: PlaceholderSource,
  onString: (item: string) => void,
): void {
  if (typeof value === "string") {
    onString(value);
  } else if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) visitStrings(child, onString);
  }
}

/**
 * Every variable name a value reads as `{env:VAR}` or
 * `{basic:USER_VAR:PASS_VAR}`, at any depth, sorted.
 */
export function collectEnvPlaceholderNames(value: PlaceholderSource): string[] {
  const names = new Set<string>();
  visitStrings(value, (item) => {
    for (const match of item.matchAll(ENV_PLACEHOLDER_NAME_PATTERN)) {
      if (match[1] !== undefined) names.add(match[1]);
    }
    for (const match of item.matchAll(BASIC_PLACEHOLDER_PATTERN)) {
      for (const name of [match[1], match[2]]) {
        if (name !== undefined && name !== "") names.add(name);
      }
    }
  });
  return [...names].sort();
}

/** Whether any string in `value`, at any depth, holds a `{basic:…}` placeholder. */
export function containsBasicPlaceholder(value: PlaceholderSource): boolean {
  let found = false;
  visitStrings(value, (item) => {
    found ||= item.includes("{basic:");
  });
  return found;
}
