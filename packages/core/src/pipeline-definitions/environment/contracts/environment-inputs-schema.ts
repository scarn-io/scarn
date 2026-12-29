/**
 * The JSON Schema shape a named environment's `inputs` must have: a flat
 * object of string properties. The environment format checks any
 * `inputsSchemaJson` it is given, so the worker only ever sees inputs it can
 * render into environment variables. The SDK keeps a copy of the name rule
 * and the token helpers for its authoring checks
 * (`packages/sdks/js/src/environments/environment-input-names.ts`), tested
 * against these in `tests/pipeline-definitions/environment/unit/sdk-input-names-copy.test.ts`.
 */
import { ENVIRONMENT_INPUT_NAME_PATTERN } from "@scarn/shared-core/environment";
import { isSecretLookingEnvName } from "@scarn/sdk/steps";

export { ENVIRONMENT_INPUT_NAME_PATTERN };

const OBJECT_KEYWORDS = new Set([
  "$schema",
  "type",
  "properties",
  "required",
  "additionalProperties",
  "title",
  "description",
]);

const STRING_CHECK_KEYWORDS = new Set([
  "format",
  "pattern",
  "minLength",
  "maxLength",
]);

const STRING_KEYWORDS = new Set([
  ...STRING_CHECK_KEYWORDS,
  "type",
  "enum",
  "const",
  "default",
  "title",
  "description",
  "allOf",
]);

const isRecord = (
  // eslint-disable-next-line local/no-unknown-parameter-type -- any JSON value
  value: unknown,
): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function stringCheckProblem(
  // eslint-disable-next-line local/no-unknown-parameter-type -- any JSON value
  check: unknown,
): string | undefined {
  if (!isRecord(check)) return "allOf entries must be objects";
  const extra = Object.keys(check).find(
    (key) => !STRING_CHECK_KEYWORDS.has(key),
  );
  if (extra !== undefined) return `"${extra}" is not supported inside allOf`;
  return undefined;
}

function fieldProblem(
  // eslint-disable-next-line local/no-unknown-parameter-type -- any JSON value
  field: unknown,
): string | undefined {
  if (!isRecord(field)) return "must be a JSON Schema object";
  if (field["type"] !== "string") return 'must have type "string"';
  const extra = Object.keys(field).find((key) => !STRING_KEYWORDS.has(key));
  if (extra !== undefined) {
    return `"${extra}" is not supported; inputs are strings`;
  }
  const values = field["enum"];
  if (
    values !== undefined &&
    (!Array.isArray(values) ||
      values.some((value) => typeof value !== "string"))
  ) {
    return "enum values must be strings";
  }
  for (const key of ["const", "default", "pattern", "format"] as const) {
    if (field[key] !== undefined && typeof field[key] !== "string") {
      return `${key} must be a string`;
    }
  }
  for (const key of ["minLength", "maxLength"] as const) {
    if (field[key] !== undefined && !Number.isInteger(field[key])) {
      return `${key} must be an integer`;
    }
  }
  const allOf = field["allOf"];
  if (allOf === undefined) return undefined;
  if (!Array.isArray(allOf)) return "allOf must be an array";
  for (const check of allOf) {
    const problem = stringCheckProblem(check);
    if (problem !== undefined) return problem;
  }
  return undefined;
}

/** Why an input name can't be used, or `undefined` when it can. */
export function environmentInputNameProblem(name: string): string | undefined {
  if (!ENVIRONMENT_INPUT_NAME_PATTERN.test(name)) {
    return `must match ${String(ENVIRONMENT_INPUT_NAME_PATTERN)}`;
  }
  if (isSecretLookingEnvName(name)) {
    return "looks like a secret; inputs are not secret, so use Env.secret() or Env.inherit({ secret: true }) in vars instead";
  }
  return undefined;
}

export type EnvironmentInputsSchemaProblem = {
  /** Path inside the schema, e.g. `["properties", "appUrl"]`. */
  readonly path: readonly string[];
  readonly message: string;
};

/**
 * Every reason `schema` is not a flat object of string properties with
 * usable names. Empty when it fits.
 */
export function environmentInputsSchemaProblems(
  // eslint-disable-next-line local/no-unknown-parameter-type -- any JSON value
  schema: unknown,
): EnvironmentInputsSchemaProblem[] {
  if (!isRecord(schema) || schema["type"] !== "object") {
    return [
      { path: [], message: 'inputs must be a JSON Schema of type "object"' },
    ];
  }
  const problems: EnvironmentInputsSchemaProblem[] = [];
  for (const key of Object.keys(schema)) {
    if (!OBJECT_KEYWORDS.has(key)) {
      problems.push({ path: [key], message: `"${key}" is not supported` });
    }
  }
  const additional = schema["additionalProperties"];
  if (additional !== undefined && additional !== false) {
    problems.push({
      path: ["additionalProperties"],
      message: "must be false; inputs are a fixed set of fields",
    });
  }
  const properties = schema["properties"] ?? {};
  if (!isRecord(properties)) {
    return [
      ...problems,
      { path: ["properties"], message: "must be an object" },
    ];
  }
  for (const [name, field] of Object.entries(properties)) {
    const nameProblem = environmentInputNameProblem(name);
    if (nameProblem !== undefined) {
      problems.push({
        path: ["properties", name],
        message: `input "${name}" ${nameProblem}`,
      });
    }
    const problem = fieldProblem(field);
    if (problem !== undefined) {
      problems.push({
        path: ["properties", name],
        message: `input "${name}" ${problem}`,
      });
    }
  }
  const required = schema["required"];
  if (required !== undefined) {
    if (
      !Array.isArray(required) ||
      required.some((name) => typeof name !== "string")
    ) {
      problems.push({
        path: ["required"],
        message: "must be an array of input names",
      });
    } else {
      for (const name of required as string[]) {
        if (!Object.hasOwn(properties, name)) {
          problems.push({
            path: ["required"],
            message: `input "${name}" is required but not declared`,
          });
        }
      }
    }
  }
  return problems;
}

/** The names an inputs JSON Schema declares. */
export function environmentInputNames(
  // eslint-disable-next-line local/no-unknown-parameter-type -- any JSON value
  schema: unknown,
): string[] {
  if (!isRecord(schema) || !isRecord(schema["properties"])) return [];
  return Object.keys(schema["properties"]);
}

/** The names an inputs JSON Schema requires: those without a default that aren't optional. */
export function requiredEnvironmentInputNames(
  // eslint-disable-next-line local/no-unknown-parameter-type -- any JSON value
  schema: unknown,
): string[] {
  if (!isRecord(schema) || !Array.isArray(schema["required"])) return [];
  return schema["required"].filter(
    (name): name is string => typeof name === "string",
  );
}

const TEMPLATE_TOKEN = /\{\{([^}]*)\}\}/g;

/** The path inside every `{{…}}` token in `value`, e.g. `inputs.appUrl`. */
export function templateTokenPaths(value: string): string[] {
  return [...value.matchAll(TEMPLATE_TOKEN)].map((match) =>
    (match[1] ?? "").trim(),
  );
}

/** The part after `inputs.` of every `{{inputs.…}}` token in `value`. */
export function environmentInputTokens(value: string): string[] {
  return templateTokenPaths(value)
    .filter((path) => path.startsWith("inputs."))
    .map((path) => path.slice("inputs.".length));
}
