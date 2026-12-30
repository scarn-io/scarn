import type {
  AnyJsonObject,
  AnyJsonValue,
} from "@scarn/core/common/contracts/json";

// `code` steps are plain functions instead of LLM prompts — the worker
// resolves `entrypointJson` (below) against the target repo's checkout, finds
// the step by its `key` in `sourceFile` and calls its function directly,
// skipping prompt rendering entirely. `mcp_tool` steps call one MCP tool on
// the worker with no LLM, described by `toolCallJson`. The
// dormant `built_in` value is left untouched for whatever first-party/
// shipped-by-Scarn meaning it may get later.
export const stepDefinitionKindValues = [
  "built_in",
  "user_defined",
  "code",
  "mcp_tool",
] as const;

export const stepDefinitionStatusValues = [
  "draft",
  "active",
  "archived",
] as const;

export type StepDefinitionKind = (typeof stepDefinitionKindValues)[number];

export type StepDefinitionStatus = (typeof stepDefinitionStatusValues)[number];

/**
 * A step's concurrency limit. `per` is set only for a project-wide limit;
 * omitted means per work item.
 */
export type StepConcurrency = {
  max: number;
  waiting: number;
  per?: "workItem" | "project" | undefined;
};

/**
 * A source-file entrypoint: the module that defines the step. The
 * unserializable `fn` reference is never sent over the wire; the worker later
 * `import()`s `sourceFile` from its own checkout and locates the step in that
 * module by the step definition's `key`. Stored without a `kind`.
 */
export type SourceFileEntrypoint = {
  sourceFile: string;
};

/**
 * A package entrypoint: `factory(options)` exported by `module` of
 * `package@resolvedVersion`, which the worker installs into its own cache and
 * checks against `integrity`. `options.key` is the step's key. See
 * `packageEntrypointSchema` in `@scarn/shared-core/steps`.
 */
export type PackageEntrypoint = {
  kind: "package";
  package: string;
  versionSpec: string;
  resolvedVersion: string;
  integrity: string;
  module: string;
  factory: string;
  options: AnyJsonObject;
};

/** A `kind: "code"` step's portable entrypoint. */
export type StepDefinitionEntrypoint = SourceFileEntrypoint | PackageEntrypoint;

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
