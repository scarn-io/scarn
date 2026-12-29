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
import { z } from "zod";
import { toolHealthCheckSchema } from "../health-checks";
import { AuthoringError } from "../pipelines/errors";

const mcpCheckInputSchema = toolHealthCheckSchema
  .omit({ kind: true, mcp: true, name: true })
  .extend({ enabled: z.boolean().optional() })
  .strict();

const mcpCheckPatchSchema = toolHealthCheckSchema
  .pick({
    tool: true,
    args: true,
    timeoutSeconds: true,
    severity: true,
    serialGroup: true,
  })
  .partial()
  .strict();

type ToolCheckAuthoring = Omit<
  z.input<typeof toolHealthCheckSchema>,
  "kind" | "mcp" | "name"
>;

/** A health check on a connector's server: a tool check without `mcp`/`name`. */
export type McpCheckInput = ToolCheckAuthoring & { enabled?: boolean };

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

export function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) =>
      issue.path.length > 0
        ? `${issue.path.map(String).join(".")}: ${issue.message}`
        : issue.message,
    )
    .join("; ");
}

/**
 * Problems with one authored health check, prefixed with `at`: a name that is
 * empty or holds a ".", or an invalid check.
 */
export function mcpCheckInputProblems(
  at: string,
  name: string,
  check: McpCheckInput,
): string[] {
  const problems: string[] = [];
  if (name.trim().length === 0 || name.includes(".")) {
    problems.push(`${at}: name must be non-empty and contain no "."`);
  }
  const parsed = mcpCheckInputSchema.safeParse(check);
  if (!parsed.success) problems.push(`${at}: ${formatIssues(parsed.error)}`);
  return problems;
}

/** Throws on an invalid check; `what` names the owner, e.g. `defineConnector "x"`. */
export function assertCheckInput(
  what: string,
  name: string,
  check: McpCheckInput,
): void {
  if (name.trim().length === 0 || name.includes(".")) {
    throw new AuthoringError(
      "CONNECTOR_CHECK_INVALID",
      `${what}: health check name "${name}" must be non-empty and contain no ".".`,
    );
  }
  const parsed = mcpCheckInputSchema.safeParse(check);
  if (!parsed.success) {
    throw new AuthoringError(
      "CONNECTOR_CHECK_INVALID",
      `${what} health check "${name}": ${formatIssues(parsed.error)}`,
    );
  }
}

/** Throws on a patch `overrideCheck` can't apply. */
export function assertCheckPatch(
  what: string,
  name: string,
  patch: McpCheckPatch,
): void {
  const parsed = mcpCheckPatchSchema.safeParse(patch);
  if (!parsed.success) {
    throw new AuthoringError(
      "CONNECTOR_CHECK_INVALID",
      `${what}.overrideCheck("${name}"): ${formatIssues(parsed.error)}`,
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
