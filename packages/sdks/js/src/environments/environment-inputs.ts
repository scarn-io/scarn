/**
 * A named environment's `inputs`: a `z.object` of non-secret, string-like
 * fields, stored as JSON Schema and bound at a step with `env.with(...)`
 * (ADR 0039).
 */
import { z } from "zod";
import type { JsonSchemaObject } from "../contracts/pipeline-document/json";
import {
  environmentInputNameProblem,
  environmentInputsSchemaProblems,
} from "../environment-inputs-schema";
import { schemaToJson } from "../steps/json-schema";
import {
  createPromptInputProxy,
  type PromptInputProxy,
} from "../steps/prompt-template";
import { AuthoringError } from "../pipelines/errors";

/** What `defineEnvironment`'s `inputs` accepts. */
export type EnvironmentInputsSchema = z.ZodObject;

/**
 * The `inputs` a named environment's `vars` function receives: each field
 * reads as its `{{inputs.NAME}}` token.
 */
export type EnvironmentInputsProxy<TInputs extends EnvironmentInputsSchema> =
  PromptInputProxy<z.output<TInputs>>;

type ZodDef = {
  readonly type: string;
  readonly innerType?: z.ZodType;
  readonly checks?: readonly { readonly _zod: { readonly def: ZodCheckDef } }[];
  readonly entries?: Readonly<Record<string, unknown>>;
  readonly values?: readonly unknown[];
};

type ZodCheckDef = { readonly check: string; readonly format?: string };

const WRAPPER_TYPES = new Set(["optional", "default"]);

const STRING_CHECKS = new Set([
  "string_format",
  "min_length",
  "max_length",
  "length_equals",
]);

const defOf = (schema: z.ZodType): ZodDef =>
  (schema as unknown as { _zod: { def: ZodDef } })._zod.def;

function stringLikeProblem(schema: z.ZodType): string | undefined {
  let def = defOf(schema);
  while (WRAPPER_TYPES.has(def.type) && def.innerType !== undefined) {
    def = defOf(def.innerType);
  }
  if (def.type === "string") {
    const check = (def.checks ?? []).find(
      ({ _zod }) => !STRING_CHECKS.has(_zod.def.check),
    );
    return check === undefined
      ? undefined
      : `has a ${check._zod.def.check === "overwrite" ? "transform" : "refinement"} JSON Schema can't express`;
  }
  if (def.type === "enum") {
    return Object.values(def.entries ?? {}).every(
      (value) => typeof value === "string",
    )
      ? undefined
      : "is an enum of non-string values";
  }
  if (def.type === "literal") {
    return (def.values ?? []).every((value) => typeof value === "string")
      ? undefined
      : "is a non-string literal";
  }
  return `is ${def.type === "pipe" || def.type === "transform" ? "a transform" : `a z.${def.type}()`}`;
}

/**
 * Throws unless `schema` is a `z.object` whose fields are string-like
 * (`z.string()` and its formats and checks, a `z.enum` of strings, a string
 * `z.literal`, wrapped at most in `.optional()`, `.default()` and
 * `.describe()`) and whose names don't look like secrets. Returns the
 * stored JSON Schema, checked to be a flat object of string properties.
 * `owner` prefixes every error, e.g. `Environment "browser"`.
 */
export function assertStringInputs(
  // eslint-disable-next-line local/no-unknown-parameter-type -- any authored schema
  schema: unknown,
  owner = "Environment",
): JsonSchemaObject {
  if (!(schema instanceof z.ZodObject)) {
    throw new AuthoringError(
      "ENVIRONMENT_INPUT_INVALID",
      `${owner}: inputs must be a z.object({ … }).`,
    );
  }
  for (const [name, field] of Object.entries<z.ZodType>(schema.shape)) {
    const nameProblem = environmentInputNameProblem(name);
    if (nameProblem !== undefined) {
      throw new AuthoringError(
        "ENVIRONMENT_INPUT_INVALID",
        `${owner} input "${name}": ${nameProblem}.`,
      );
    }
    const problem = stringLikeProblem(field);
    if (problem !== undefined) {
      throw new AuthoringError(
        "ENVIRONMENT_INPUT_INVALID",
        `${owner} input "${name}" ${problem}; environment inputs are strings (z.string(), z.url(), z.enum([...]), a string z.literal, optionally .optional() or .default()).`,
      );
    }
  }
  let json: Record<string, unknown>;
  try {
    json = schemaToJson(schema, { io: "input" });
  } catch (error) {
    throw new Error(
      `${owner}: inputs can't be converted to JSON Schema: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  const stored: JsonSchemaObject = { ...json, additionalProperties: false };
  delete stored["$schema"];
  const problems = environmentInputsSchemaProblems(stored);
  if (problems.length > 0) {
    throw new AuthoringError(
      "ENVIRONMENT_INPUT_INVALID",
      `${owner}: ${problems.map((problem) => problem.message).join("; ")}.`,
    );
  }
  return stored;
}

/** The `{ inputs }` proxy a named environment's `vars` function receives. */
export function createEnvironmentInputsProxy<
  TInputs extends EnvironmentInputsSchema,
>(): EnvironmentInputsProxy<TInputs> {
  return createPromptInputProxy<z.output<TInputs>>(["inputs"]);
}
