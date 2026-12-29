/**
 * The health-check format: a step's `healthChecksJson`, which the step
 * upsert route embeds and the worker runs before the agent starts.
 */
import { z } from "zod";

/**
 * Severity of a step-declared health check.
 *
 * `required` (default) fails the step immediately if the check fails.
 * `warn` is advisory — it is reported but never fails the step.
 */
export const healthCheckSeverityValues = ["required", "warn"] as const;
export type HealthCheckSeverity = (typeof healthCheckSeverityValues)[number];

/**
 * Fields shared by every health-check `kind`: the scheduling/reporting
 * envelope read by `runPhase`/`runLane` (`packages/worker`), which never
 * looks past `severity`/`serialGroup` regardless of what a check actually
 * verifies.
 *
 * By default, checks run in parallel with each other (grouped only by
 * `severity` — see `healthCheckSeverityValues`). Set `serialGroup` to a
 * shared string on any checks that contend over the same underlying resource
 * (e.g. two checks against the same database, or two checks that can't share
 * a browser instance) — checks with the same `serialGroup` value run one at
 * a time, in declaration order, while still running concurrently with every
 * other check/group. See `runHealthChecks` (`packages/worker`) for the
 * execution model this backs.
 */
const healthCheckBaseSchema = z.object({
  name: z.string().trim().min(1).optional().describe("A label for reports."),
  severity: z
    .enum(healthCheckSeverityValues)
    .default("required")
    .describe(
      "`required` fails the step when the check fails; `warn` only reports it.",
    ),
  timeoutSeconds: z
    .number()
    .gt(0)
    .max(3600)
    .default(15)
    .describe("Seconds before the check fails, up to 3600."),
  serialGroup: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      "Checks sharing a group run one at a time, in order; other checks run in parallel.",
    ),
});

/**
 * A health check verified by forcing a real OpenCode tool call against the
 * launched environment before the agent starts working.
 *
 * `tool` is a bare tool name when `mcp` is set (resolved at runtime to
 * `${mcp}_${tool}`, matching OpenCode's MCP tool-naming convention), or a flat
 * tool id otherwise (plugin tools, standalone tools, built-ins already share
 * one flat namespace, so no qualifier applies).
 */
export const toolHealthCheckSchema = healthCheckBaseSchema
  .extend({
    kind: z.literal("tool").default("tool"),
    tool: z.string().trim().min(1),
    mcp: z.string().trim().min(1).optional(),
    args: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()
  .meta({
    id: "ToolHealthCheck",
    description:
      "A health check that forces an OpenCode tool call: `tool` is a bare tool name when `mcp` names the MCP server, or a flat tool id otherwise.",
  });

/**
 * A health check verified by running a command through OpenCode's `bash`
 * tool inside the step's actual execution environment, and reading the real
 * exit code back out of the tool result (not just call-completion status —
 * see `force-and-verify-cli-health-check.ts`).
 */
export const cliHealthCheckSchema = healthCheckBaseSchema
  .extend({
    kind: z.literal("cli"),
    command: z.array(z.string().min(1)).min(1),
    expectExitCode: z.int().default(0),
  })
  .strict()
  .meta({
    id: "CliHealthCheck",
    description:
      "A health check that runs `command` in the step's environment and expects exit code `expectExitCode` (default 0).",
  });

/**
 * Every already-persisted `healthChecksJson` (DB rows, pushed step files) was
 * written before `kind` existed. `z.discriminatedUnion` reads the raw input
 * to pick a branch before any per-branch `.default()` applies, so a legacy
 * check with no `kind` field at all would otherwise fail to match either arm
 * — this preprocess step defaults it to `"tool"` first so those checks keep
 * parsing unchanged.
 */
// eslint-disable-next-line local/no-unknown-parameter-type -- z.preprocess's callback is the raw-input boundary itself, before any schema has validated the shape
function injectDefaultKind(value: unknown): unknown {
  if (typeof value === "object" && value !== null && !("kind" in value)) {
    return { ...value, kind: "tool" };
  }
  return value;
}

export const healthCheckSchema = z
  .preprocess(
    injectDefaultKind,
    z.discriminatedUnion("kind", [toolHealthCheckSchema, cliHealthCheckSchema]),
  )
  .meta({
    id: "HealthCheck",
    description:
      "A check run against the step's environment before the agent starts: a `tool` check (the default when `kind` is omitted) or a `cli` check.",
  });

/**
 * The full value of a step's `healthChecks` field.
 */
export const healthChecksSchema = z.array(healthCheckSchema);

export type ToolHealthCheck = z.infer<typeof toolHealthCheckSchema>;
export type CliHealthCheck = z.infer<typeof cliHealthCheckSchema>;
export type HealthCheck = z.infer<typeof healthCheckSchema>;
export type HealthChecks = z.infer<typeof healthChecksSchema>;

/** The request shape of one health check: `kind` may be omitted on a tool check. */
export type HealthCheckInput =
  z.input<typeof toolHealthCheckSchema> | z.input<typeof cliHealthCheckSchema>;
