import { CoreValidationError } from "@scarn/core/lib/errors";
import type {
  AnyJsonObject,
  AnyJsonValue,
} from "@scarn/core/common/contracts/json";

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
 * `packageEntrypointSchema` in `@scarn/sdk/contracts/package-entrypoint`.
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

export const isPackageEntrypoint = (
  entrypoint: StepDefinitionEntrypoint,
): entrypoint is PackageEntrypoint => "kind" in entrypoint;

/** Whether `entrypoint` names something to run; write rules only. */
export const entrypointIsComplete = (
  entrypoint: StepDefinitionEntrypoint,
): boolean =>
  isPackageEntrypoint(entrypoint)
    ? entrypoint.package.trim() !== "" && entrypoint.factory.trim() !== ""
    : entrypoint.sourceFile.trim() !== "";

/**
 * Write rules for a code step's entrypoint: it names something to run, and a
 * package entrypoint's `options.key` is the step's key (the worker checks the
 * factory's step against it).
 */
export const assertCodeEntrypoint = (
  key: string,
  entrypointJson: StepDefinitionEntrypoint | null,
): void => {
  if (!entrypointJson || !entrypointIsComplete(entrypointJson)) {
    throw new CoreValidationError(
      "Step definition of kind 'code' requires entrypointJson: { sourceFile } or a package entrypoint",
      "STEP_DEFINITION_ENTRYPOINT_REQUIRED",
    );
  }
  if (
    isPackageEntrypoint(entrypointJson) &&
    entrypointJson.options["key"] !== key
  ) {
    throw new CoreValidationError(
      `Step definition "${key}" has a package entrypoint whose options.key is not the step's key`,
      "STEP_DEFINITION_ENTRYPOINT_KEY_MISMATCH",
    );
  }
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
