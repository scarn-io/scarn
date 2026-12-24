import type {
  AnyJsonObject,
  AnyJsonValue,
} from "@scarn/core/common/contracts/json";

/**
 * What a worker reports when its agent ends its turn with a yield. `message`
 * is the turn's final text; it is posted to the conversation, not stored on
 * the Task.
 */
export type TaskRunYield = {
  message: string;
  workBranch?: string | null | undefined;
  createdFromBranch?: string | null | undefined;
  headCommit?: string | null | undefined;
  sessionObjectKey?: string | null | undefined;
  /** Size in bytes of the exported session, as the worker uploaded it. */
  sessionSizeBytes?: number | null | undefined;
  sessionRestored?: boolean | null | undefined;
};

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
