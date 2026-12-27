/**
 * The rules a named environment's input bindings must meet, shared by step
 * publish and Task startup (ADR 0039): every required input is bound, no
 * binding names an undeclared input, a literal value matches its field's
 * JSON Schema, and every `{{input.X}}` in a binding names a field of the
 * step's input. Template values are only checked once rendered, by the
 * worker.
 */
import Ajv2020, {
  type ErrorObject,
  type ValidateFunction,
} from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { CoreValidationError } from "@scarn/core/lib/errors";

export const ENVIRONMENT_INPUT_MISSING = "ENVIRONMENT_INPUT_MISSING";
export const ENVIRONMENT_INPUT_UNKNOWN = "ENVIRONMENT_INPUT_UNKNOWN";
export const ENVIRONMENT_INPUT_INVALID = "ENVIRONMENT_INPUT_INVALID";

export type EnvironmentInputProblemCode =
  | typeof ENVIRONMENT_INPUT_MISSING
  | typeof ENVIRONMENT_INPUT_UNKNOWN
  | typeof ENVIRONMENT_INPUT_INVALID;

export type EnvironmentInputProblem = {
  readonly code: EnvironmentInputProblemCode;
  /** The environment input the problem is about. */
  readonly input: string;
  /** The rule that failed, e.g. `required`, `format "uri"`, `enum`, `minLength 3`. */
  readonly rule: string;
  readonly message: string;
};

type JsonObject = Readonly<Record<string, unknown>>;

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);

const compiledFields = new Map<string, ValidateFunction>();

const fieldValidator = (field: JsonObject): ValidateFunction => {
  const key = JSON.stringify(field);
  const cached = compiledFields.get(key);
  if (cached) return cached;
  const compiled = ajv.compile(field);
  compiledFields.set(key, compiled);
  return compiled;
};

const isRecord = (
  // eslint-disable-next-line local/no-unknown-parameter-type -- any JSON value
  value: unknown,
): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const propertiesOf = (
  // eslint-disable-next-line local/no-unknown-parameter-type -- any JSON value
  schema: unknown,
): JsonObject | undefined => {
  const properties = isRecord(schema) ? schema["properties"] : undefined;
  return isRecord(properties) ? properties : undefined;
};

const requiredNamesOf = (
  // eslint-disable-next-line local/no-unknown-parameter-type -- any JSON value
  schema: unknown,
): string[] => {
  const required = isRecord(schema) ? schema["required"] : undefined;
  return Array.isArray(required)
    ? required.filter((name): name is string => typeof name === "string")
    : [];
};

const TEMPLATE_TOKEN = /\{\{([^}]*)\}\}/g;

const templateTokenPaths = (value: string): string[] =>
  [...value.matchAll(TEMPLATE_TOKEN)].map((match) => (match[1] ?? "").trim());

const fieldSchemaOf = (
  inputsSchemaJson: JsonObject | undefined,
  name: string,
): JsonObject | undefined => {
  const field = propertiesOf(inputsSchemaJson)?.[name];
  return isRecord(field) ? field : undefined;
};

/** A failed ajv keyword as a rule people can read, e.g. `format "uri"`. */
export const describeAjvRule = (error: ErrorObject): string => {
  const params = error.params as Record<string, unknown>;
  switch (error.keyword) {
    case "format":
      return `format "${String(params["format"])}"`;
    case "pattern":
      return `pattern ${String(params["pattern"])}`;
    case "minLength":
    case "maxLength":
      return `${error.keyword} ${String(params["limit"])}`;
    case "enum": {
      const allowed = params["allowedValues"];
      return Array.isArray(allowed)
        ? `enum (${allowed.map((value) => JSON.stringify(value)).join(", ")})`
        : "enum";
    }
    case "const":
      return `const ${JSON.stringify(params["allowedValue"])}`;
    default:
      return error.keyword;
  }
};

/**
 * Checks one input value against its field schema; the failed rules, or an
 * empty list when it matches. The worker's rendered values need the same
 * check.
 */
export const environmentInputValueRules = (
  field: JsonObject,
  value: string,
): string[] => {
  const validate = fieldValidator(field);
  if (validate(value)) return [];
  return [...new Set((validate.errors ?? []).map(describeAjvRule))];
};

const isTemplate = (value: string): boolean => value.includes("{{");

/**
 * Every problem with `bindings` for an environment whose inputs are
 * `inputsSchemaJson`. Pass `stepInputSchemaJson` to also check that each
 * `{{input.X}}` names a top-level field of the step's input; leave it out
 * where the step's input isn't known (startup). Empty when it all fits.
 */
export const checkEnvironmentInputBindings = (
  inputsSchemaJson: JsonObject | undefined,
  bindings: Readonly<Record<string, string>> | undefined,
  // eslint-disable-next-line local/no-unknown-parameter-type -- any JSON value
  stepInputSchemaJson?: unknown,
): EnvironmentInputProblem[] => {
  const bound = bindings ?? {};
  const declared = Object.keys(propertiesOf(inputsSchemaJson) ?? {});
  const problems: EnvironmentInputProblem[] = [];

  for (const name of requiredNamesOf(inputsSchemaJson)) {
    if (Object.hasOwn(bound, name)) continue;
    if (fieldSchemaOf(inputsSchemaJson, name)?.["default"] !== undefined) {
      continue;
    }
    problems.push({
      code: ENVIRONMENT_INPUT_MISSING,
      input: name,
      rule: "required",
      message: `input "${name}" is required but not bound`,
    });
  }

  const stepProperties = propertiesOf(stepInputSchemaJson);
  const stepFields =
    stepProperties === undefined ? undefined : Object.keys(stepProperties);
  for (const [name, value] of Object.entries(bound)) {
    if (!declared.includes(name)) {
      problems.push({
        code: ENVIRONMENT_INPUT_UNKNOWN,
        input: name,
        rule: "additionalProperties",
        message: `input "${name}" is not declared; declared inputs: ${declared.join(", ") || "none"}`,
      });
      continue;
    }
    if (isTemplate(value)) {
      if (stepFields === undefined) continue;
      for (const path of templateTokenPaths(value)) {
        const [root, field] = path.split(".");
        if (root !== "input" || field === undefined) continue;
        if (stepFields.includes(field)) continue;
        problems.push({
          code: ENVIRONMENT_INPUT_INVALID,
          input: name,
          rule: "step input field",
          message: `input "${name}" uses {{${path}}}, but the step's input has no field "${field}"; fields: ${stepFields.join(", ") || "none"}`,
        });
      }
      continue;
    }
    const field = fieldSchemaOf(inputsSchemaJson, name);
    if (field === undefined) continue;
    for (const rule of environmentInputValueRules(field, value)) {
      problems.push({
        code: ENVIRONMENT_INPUT_INVALID,
        input: name,
        rule,
        message: `input "${name}" value ${JSON.stringify(value)} fails ${rule}`,
      });
    }
  }
  return problems;
};

/**
 * The bindings' problems as one 422 carrying the first problem's code, or
 * `null` when they fit. The message names the environment, each input and
 * the rule that failed.
 */
export const environmentInputBindingsError = (
  environmentName: string,
  problems: readonly EnvironmentInputProblem[],
): CoreValidationError | null => {
  const [first] = problems;
  if (first === undefined) return null;
  return new CoreValidationError(
    `Environment "${environmentName}": ${problems.map((problem) => problem.message).join("; ")}`,
    first.code,
    {
      name: environmentName,
      input: first.input,
      rule: first.rule,
      problems: problems.map(({ code, input, rule }) => ({
        code,
        input,
        rule,
      })),
    },
  );
};
