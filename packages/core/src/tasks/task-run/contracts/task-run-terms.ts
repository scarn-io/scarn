import type {
  AnyJsonObject,
  AnyJsonValue,
} from "@scarn/core/common/contracts/json";

// `pending` mirrors `taskStatusEnum`'s own schema-level addition
// (see schema.ts) — added here purely so this TS union stays a superset of
// the DB enum (`DrizzleTaskRunRepo` assigns `row.status` directly).
// Nothing in this entity or its callers assigns/interprets `"pending"` yet
// — the `maxConcurrency` promotion mechanism that ever produces it is a
// later phase's job.
export const taskRunStatusValues = [
  "pending",
  "queued",
  "running",
  "succeeded",
  "failed",
  "timeout",
  "abandoned",
  "cancelled",
  "skipped",
  "yielded",
] as const;

export type TaskRunStatus = (typeof taskRunStatusValues)[number];

export const taskKindValues = ["agent", "code", "mcp_tool"] as const;

export type TaskKind = (typeof taskKindValues)[number];

/** The outcome a worker reports when it completes a Task. */
export const taskRunResultStatusValues = ["succeeded", "failed"] as const;

export type TaskRunResultStatus = (typeof taskRunResultStatusValues)[number];

/**
 * A `kind: "mcp_tool"` task's tool call, copied from its step definition:
 * the server key in the step's MCP config, the tool's name on it, the args
 * template rendered against the task's input, and the tool's JSON Schemas.
 */
export type TaskToolCall = {
  server: string;
  tool: string;
  argsTemplate: AnyJsonValue;
  toolSchemas: {
    input: AnyJsonObject | boolean;
    output: AnyJsonObject | boolean | null;
  };
};

/**
 * A `kind: "code"` task's portable entrypoint, copied from its step: the
 * module the worker imports from its own checkout to find the step function,
 * or a factory in an npm package the worker installs into its cache.
 */
export type TaskEntrypoint =
  | {
      sourceFile: string;
    }
  | {
      kind: "package";
      package: string;
      versionSpec: string;
      resolvedVersion: string;
      integrity: string;
      module: string;
      factory: string;
      options: AnyJsonObject;
    };
