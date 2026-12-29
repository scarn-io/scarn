/**
 * Health checks on a connector: the authored check
 * shape, the op log the builder methods append to, and `resolveChecks`, which
 * replays the log at compile time. Precedence:
 *
 * - `overrideCheck` patches fields; later patches of the same field win and
 *   `args` is replaced whole. It never changes whether a check is enabled, so a
 *   `disableCheck` wins over it regardless of order.
 * - Between `enableCheck`, `disableCheck` and `disableAllChecks`, the last op
 *   touching a check wins. `disableAllChecks` disables every check known at
 *   that point; a later `enableCheck` or `addCheck` turns checks back on.
 */
import type { ToolHealthCheck } from "../generated/types.gen";
import { AuthoringError } from "../pipelines/errors";

/** A health check on a connector's server: a tool check without `mcp`/`name`. */
export type McpCheckInput = Omit<ToolHealthCheck, "kind" | "mcp" | "name"> & {
  enabled?: boolean;
};

/** The fields `overrideCheck` may change. */
export type McpCheckPatch = Partial<
  Pick<
    McpCheckInput,
    "tool" | "args" | "timeoutSeconds" | "severity" | "serialGroup"
  >
>;

export type McpOp =
  | {
      readonly op: "override";
      readonly name: string;
      readonly patch: McpCheckPatch;
    }
  | { readonly op: "enable"; readonly name: string }
  | { readonly op: "disable"; readonly name: string }
  | { readonly op: "add"; readonly name: string; readonly check: McpCheckInput }
  | { readonly op: "disableAll" };

export type ResolvedMcpCheck = {
  readonly name: string;
  readonly check: McpCheckInput;
  readonly enabled: boolean;
};

export function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

const CHECK_INPUT_KEYS: ReadonlySet<string> = new Set([
  "tool",
  "args",
  "timeoutSeconds",
  "severity",
  "serialGroup",
  "enabled",
]);
const CHECK_PATCH_KEYS: ReadonlySet<string> = new Set([
  "tool",
  "args",
  "timeoutSeconds",
  "severity",
  "serialGroup",
]);

function unknownKeys(value: object, known: ReadonlySet<string>): string[] {
  return Object.keys(value).filter((key) => !known.has(key));
}

function checkNameInvalid(name: string): boolean {
  return name.trim().length === 0 || name.includes(".");
}

/**
 * Problems with one authored health check's name, prefixed with `at`: empty
 * or holding a ".". The server checks the check's fields at push.
 */
export function mcpCheckInputProblems(at: string, name: string): string[] {
  return checkNameInvalid(name)
    ? [`${at}: name must be non-empty and contain no "."`]
    : [];
}

/**
 * Throws on a check `addCheck` can't take: a bad name or an option it
 * doesn't know. `what` names the owner, e.g. `defineConnector "x"`.
 */
export function assertCheckInput(
  what: string,
  name: string,
  check: McpCheckInput,
): void {
  if (checkNameInvalid(name)) {
    throw new AuthoringError(
      "CONNECTOR_CHECK_INVALID",
      `${what}: health check name "${name}" must be non-empty and contain no ".".`,
    );
  }
  const unknown = unknownKeys(check, CHECK_INPUT_KEYS);
  if (unknown.length > 0) {
    throw new AuthoringError(
      "CONNECTOR_CHECK_INVALID",
      `${what} health check "${name}": unknown option ${unknown.map((key) => `"${key}"`).join(", ")}.`,
    );
  }
}

/** Throws on a patch with a field `overrideCheck` can't change. */
export function assertCheckPatch(
  what: string,
  name: string,
  patch: McpCheckPatch,
): void {
  const unknown = unknownKeys(patch, CHECK_PATCH_KEYS);
  if (unknown.length > 0) {
    throw new AuthoringError(
      "CONNECTOR_CHECK_INVALID",
      `${what}.overrideCheck("${name}"): unknown field ${unknown.map((key) => `"${key}"`).join(", ")}; it can change tool, args, timeoutSeconds, severity and serialGroup.`,
    );
  }
}

/** The authored checks' names plus every `addCheck`ed one. */
export function knownCheckNames(
  checks: Readonly<Record<string, McpCheckInput>>,
  overrides: readonly McpOp[],
): Set<string> {
  const names = new Set(Object.keys(checks));
  for (const op of overrides) {
    if (op.op === "add") names.add(op.name);
  }
  return names;
}

/**
 * Replays an op log over the authored checks and returns every check, in
 * definition then `addCheck` order, with its patched fields and whether it is
 * enabled.
 */
export function resolveChecks(
  checks: Readonly<Record<string, McpCheckInput>>,
  overrides: readonly McpOp[],
): ResolvedMcpCheck[] {
  const resolved = new Map<
    string,
    { check: McpCheckInput; enabled: boolean }
  >();
  for (const [name, check] of Object.entries(checks)) {
    resolved.set(name, { check: { ...check }, enabled: check.enabled ?? true });
  }
  for (const op of overrides) {
    if (op.op === "add") {
      resolved.set(op.name, {
        check: { ...op.check },
        enabled: op.check.enabled ?? true,
      });
    } else if (op.op === "disableAll") {
      for (const entry of resolved.values()) entry.enabled = false;
    } else {
      const entry = resolved.get(op.name);
      if (!entry) continue;
      if (op.op === "override") entry.check = { ...entry.check, ...op.patch };
      else entry.enabled = op.op === "enable";
    }
  }
  return [...resolved].map(([name, { check, enabled }]) => ({
    name,
    check,
    enabled,
  }));
}
