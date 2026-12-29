/**
 * The `{env:VAR}` and `{basic:USER_VAR:PASS_VAR}` placeholders an MCP
 * server entry reads its secrets through, and where each may appear.
 */
const ENV_PLACEHOLDER_PATTERN = /\{env:[A-Za-z_][A-Za-z0-9_]*\}/gu;
const ENV_PLACEHOLDER_NAME_PATTERN = /\{env:([^}]+)\}/gu;
const BASIC_PLACEHOLDER_VALUE_PATTERN =
  /\{basic:[A-Za-z_][A-Za-z0-9_]*:[A-Za-z_][A-Za-z0-9_]*\}/gu;
const AUTH_SCHEME_PATTERN = /^(?:bearer|basic|token)\s+/iu;

/**
 * `{basic:USER_VAR:PASS_VAR}`: the worker substitutes
 * `base64(USER_VAR + ":" + PASS_VAR)`, both read like `{env:VAR}`. Only a
 * `remote` server's `headers` may use it (`Basic {basic:EMAIL:TOKEN}`);
 * OpenCode doesn't understand it. Groups 1 and 2 are the two names.
 */
export const BASIC_PLACEHOLDER_PATTERN = /\{basic:([^}:]*):([^}]*)\}/gu;

/**
 * Whether `value` carries nothing but `{env:VAR}` or
 * `{basic:USER_VAR:PASS_VAR}` placeholders, optionally behind an HTTP auth
 * scheme (`Bearer {env:TOKEN}`, `Basic {basic:EMAIL:TOKEN}`). Anything else
 * is a literal that would be stored in plaintext, so a `local` server's
 * `environment` values and a `remote` server's `headers` values must pass it.
 * Where `{basic:…}` may appear is checked separately
 * ({@link containsBasicPlaceholder}).
 */
export function isEnvPlaceholderValue(value: string): boolean {
  if (
    value.match(ENV_PLACEHOLDER_PATTERN) === null &&
    value.match(BASIC_PLACEHOLDER_VALUE_PATTERN) === null
  ) {
    return false;
  }
  return (
    value
      .trim()
      .replace(AUTH_SCHEME_PATTERN, "")
      .replace(ENV_PLACEHOLDER_PATTERN, "")
      .replace(BASIC_PLACEHOLDER_VALUE_PATTERN, "")
      .trim() === ""
  );
}

/** A JSON-like value that may hold `{env:VAR}` placeholders in its strings. */
export type EnvPlaceholderSource =
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly EnvPlaceholderSource[]
  | { readonly [key: string]: EnvPlaceholderSource };

function visitStrings(
  value: EnvPlaceholderSource,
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
export function collectEnvPlaceholderNames(
  value: EnvPlaceholderSource,
): string[] {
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
export function containsBasicPlaceholder(value: EnvPlaceholderSource): boolean {
  let found = false;
  visitStrings(value, (item) => {
    found ||= item.includes("{basic:");
  });
  return found;
}

/**
 * Where an authored entry uses `{basic:…}` outside a `remote` server's
 * `headers`, the only place the worker substitutes it.
 */
export function basicPlaceholderIssues(
  entry: Readonly<Record<string, EnvPlaceholderSource>> & { type: string },
): { path: string; message: string }[] {
  return Object.entries(entry).flatMap(([field, value]) =>
    (entry.type === "remote" && field === "headers") ||
    !containsBasicPlaceholder(value)
      ? []
      : [
          {
            path: field,
            message:
              "may not use {basic:USER_VAR:PASS_VAR}; only a remote server's headers accept it",
          },
        ],
  );
}

/**
 * Where a server stores a literal secret: every `environment` value of a
 * `local` server and every `headers` value of a `remote` server must be
 * placeholders ({@link isEnvPlaceholderValue}). Paths are `[field, name]`.
 */
export function plaintextMcpValueIssues(server: {
  type: string;
  environment?: Readonly<Record<string, string>> | undefined;
  headers?: Readonly<Record<string, string>> | undefined;
}): { path: [string, string]; message: string }[] {
  const [field, values] =
    server.type === "local"
      ? (["environment", server.environment] as const)
      : server.type === "remote"
        ? (["headers", server.headers] as const)
        : (["environment", undefined] as const);
  return Object.entries(values ?? {}).flatMap(([name, value]) =>
    isEnvPlaceholderValue(value)
      ? []
      : [
          {
            path: [field, name] as [string, string],
            message: `must be written as {env:VAR}; a literal ${field} value would be stored in plaintext`,
          },
        ],
  );
}
