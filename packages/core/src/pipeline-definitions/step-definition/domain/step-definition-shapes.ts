import type {
  AnyJsonObject,
  AnyJsonValue,
} from "@scarn/core/common/contracts/json";

/**
 * A `kind: "code"` step's portable entrypoint: the module that defines the
 * step. The unserializable `fn` reference is never sent over the wire; the
 * worker later `import()`s `sourceFile` from its own checkout and locates the
 * step in that module by the step definition's `key`.
 */
export type StepDefinitionEntrypoint = {
  sourceFile: string;
};

/** A JSON Schema as stored: an object schema or a boolean schema. */
export type StoredJsonSchema = AnyJsonObject | boolean;

/**
 * A `kind: "mcp_tool"` step's tool call spec: the server key in the step's
 * `opencodeMcpJson`, the tool's name on that server, the args template
 * rendered against the step's input at run time, and the tool's JSON Schemas
 * from the catalog.
 */
export type StepDefinitionToolCall = {
  server: string;
  tool: string;
  argsTemplate: AnyJsonValue;
  toolSchemas: {
    input: StoredJsonSchema;
    output: StoredJsonSchema | null;
  };
};
