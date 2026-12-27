/**
 * A named environment's inputs as a run uses them (ADR 0039): each of the
 * step's bindings rendered against `{ input }`, the schema's defaults applied
 * to unbound fields, the result checked against `inputsSchemaJson`, then the
 * environment's vars rendered against `{ inputs }`. Input values are not
 * secret, so errors and logs show them.
 *
 * Rules read like the server's publish-time check
 * (`check-environment-input-bindings.ts` in core): `format "uri"`,
 * `enum ("en", "fr")`, `pattern ^feat/`, `minLength 3`, `required`.
 */
import Ajv2020, {
  type ErrorObject,
  type ValidateFunction,
} from "ajv/dist/2020";
import addFormats from "ajv-formats";
import type { ResolvedEnvironmentRefInput } from "@scarn/sdk/environment";
import { renderPromptTemplate } from "@scarn/sdk/definitions/steps";

export const ENVIRONMENT_INPUT_MISSING = "ENVIRONMENT_INPUT_MISSING";
export const ENVIRONMENT_INPUT_UNKNOWN = "ENVIRONMENT_INPUT_UNKNOWN";
export const ENVIRONMENT_INPUT_INVALID = "ENVIRONMENT_INPUT_INVALID";

export type EnvironmentInputProblemCode =
  | typeof ENVIRONMENT_INPUT_MISSING
  | typeof ENVIRONMENT_INPUT_UNKNOWN
  | typeof ENVIRONMENT_INPUT_INVALID;

export type EnvironmentInputProblem = {
  readonly code: EnvironmentInputProblemCode;
  readonly input: string;
  /** The value checked, after rendering; absent for a missing input. */
  readonly value?: string | undefined;
  readonly rule: string;
};

type JsonObject = Readonly<Record<string, unknown>>;

const ajv = new Ajv2020({ allErrors: true, strict: false, useDefaults: true });
addFormats(ajv);

const compiledSchemas = new Map<string, ValidateFunction>();

function schemaValidator(schema: JsonObject): ValidateFunction {
  const key = JSON.stringify(schema);
  const cached = compiledSchemas.get(key);
  if (cached) return cached;
  const compiled = ajv.compile(schema);
  compiledSchemas.set(key, compiled);
  return compiled;
}

function describeAjvRule(error: ErrorObject): string {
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
}

function problemOf(
  error: ErrorObject,
  values: Readonly<Record<string, unknown>>,
): EnvironmentInputProblem | null {
  const params = error.params as Record<string, unknown>;
  if (error.keyword === "required") {
    return {
      code: ENVIRONMENT_INPUT_MISSING,
      input: String(params["missingProperty"]),
      rule: "required",
    };
  }
  if (error.keyword === "additionalProperties") {
    const input = String(params["additionalProperty"]);
    return {
      code: ENVIRONMENT_INPUT_UNKNOWN,
      input,
      value: String(values[input]),
      rule: "additionalProperties",
    };
  }
  const input = error.instancePath.split("/")[1];
  if (input === undefined || input === "") return null;
  return {
    code: ENVIRONMENT_INPUT_INVALID,
    input,
    value: String(values[input]),
    rule: describeAjvRule(error),
  };
}

function describeProblem(problem: EnvironmentInputProblem): string {
  if (problem.code === ENVIRONMENT_INPUT_MISSING) {
    return `input "${problem.input}" is required but not bound`;
  }
  if (problem.code === ENVIRONMENT_INPUT_UNKNOWN) {
    return `input "${problem.input}" is not declared`;
  }
  return `input "${problem.input}" value ${JSON.stringify(problem.value)} fails ${problem.rule}`;
}

/**
 * The environment's inputs don't fit its schema once rendered. Fails the
 * step before it starts; `code` is the first problem's.
 */
export class EnvironmentInputError extends Error {
  readonly code: EnvironmentInputProblemCode;
  readonly problems: readonly EnvironmentInputProblem[];

  constructor(
    environmentLabel: string,
    problems: readonly [EnvironmentInputProblem, ...EnvironmentInputProblem[]],
  ) {
    super(`${environmentLabel}: ${problems.map(describeProblem).join("; ")}.`);
    this.name = "Scarn.EnvironmentInputInvalid";
    this.code = problems[0].code;
    this.problems = problems;
  }
}

const isTemplate = (value: string): boolean => value.includes("{{");

const isRecord = (
  // eslint-disable-next-line local/no-unknown-parameter-type -- any JSON value
  value: unknown,
): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export type EnvironmentInputValues = {
  values: Record<string, string>;
  problems: EnvironmentInputProblem[];
  /** Inputs bound to a template a dry run (no step input) could not render. */
  unrendered: string[];
};

/**
 * Renders `bindings` against `{ input: inputJson }`, fills unbound fields
 * from the schema's defaults and checks the result. With no step input (a
 * dry run, `inputJson` undefined), template bindings are left out of
 * `values` and listed in `unrendered`, and problems about them are dropped.
 */
export function environmentInputValues(input: {
  inputsSchemaJson: unknown;
  bindings: Readonly<Record<string, string>> | undefined;
  inputJson: unknown;
}): EnvironmentInputValues {
  const values: Record<string, string> = {};
  const unrendered: string[] = [];
  for (const [name, binding] of Object.entries(input.bindings ?? {})) {
    if (input.inputJson === undefined && isTemplate(binding)) {
      unrendered.push(name);
      continue;
    }
    values[name] = renderPromptTemplate(binding, { input: input.inputJson });
  }
  if (!isRecord(input.inputsSchemaJson)) {
    return { values, problems: [], unrendered };
  }
  const validate = schemaValidator(input.inputsSchemaJson);
  if (validate(values)) return { values, problems: [], unrendered };
  const problems = (validate.errors ?? [])
    .map((error) => problemOf(error, values))
    .filter(
      (problem): problem is EnvironmentInputProblem =>
        problem !== null && !unrendered.includes(problem.input),
    );
  const seen = new Set<string>();
  return {
    values,
    problems: problems.filter((problem) => {
      const key = `${problem.code}:${problem.input}:${problem.rule}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
    unrendered,
  };
}

const INPUTS_TOKEN = /\{\{\s*inputs\.([^}\s]+)\s*\}\}/g;

/**
 * `{{inputs.NAME}}` replaced by the input's value; an input without one
 * renders empty. Every other token (`{{input.…}}`, `{{env.…}}`) is left for
 * its own renderer. An input in `keep` keeps its token (a dry run's
 * unrendered template binding).
 */
export function renderEnvironmentInputTokens(
  template: string,
  inputs: Readonly<Record<string, string>>,
  keep: readonly string[] = [],
): string {
  return template.replace(INPUTS_TOKEN, (token, name: string) =>
    keep.includes(name) ? token : (inputs[name] ?? ""),
  );
}

type TemplatedVar =
  | { source: "value"; value: string }
  | { source: "inherit"; default?: string | undefined }
  | { source: "secret" };

/** The environment's vars with `{{inputs.NAME}}` rendered in values and inherit defaults. */
export function renderEnvironmentInputVars<T extends TemplatedVar>(
  vars: readonly T[],
  inputs: Readonly<Record<string, string>>,
  keep: readonly string[] = [],
): T[] {
  return vars.map((entry) => {
    if (entry.source === "value") {
      return {
        ...entry,
        value: renderEnvironmentInputTokens(entry.value, inputs, keep),
      };
    }
    if (entry.source === "inherit" && entry.default !== undefined) {
      return {
        ...entry,
        default: renderEnvironmentInputTokens(entry.default, inputs, keep),
      };
    }
    return entry;
  });
}

type NamedWithContent = Extract<
  ResolvedEnvironmentRefInput,
  { content: unknown }
>;

function namedWithContent(
  ref: ResolvedEnvironmentRefInput,
): NamedWithContent | null {
  return ref?.kind === "named" && "content" in ref ? ref : null;
}

/**
 * A claimed run's named environment with its inputs applied: the vars
 * rendered against the step's checked inputs, which are returned for the
 * log. Throws {@link EnvironmentInputError} when they don't fit. Any other
 * ref passes through with no inputs.
 */
export function applyEnvironmentInputs<T extends TemplatedVar>(input: {
  environment: ResolvedEnvironmentRefInput;
  vars: readonly T[];
  inputJson: unknown;
}): { vars: T[]; inputs: Record<string, string> | null } {
  const named = namedWithContent(input.environment);
  if (named === null) return { vars: [...input.vars], inputs: null };
  const { values, problems } = environmentInputValues({
    inputsSchemaJson: named.content.inputsSchemaJson,
    bindings: named.inputs,
    inputJson: input.inputJson ?? null,
  });
  const [first, ...rest] = problems;
  if (first !== undefined) {
    throw new EnvironmentInputError(
      `Environment ${named.name} v${String(named.version)}`,
      [first, ...rest],
    );
  }
  return {
    vars: renderEnvironmentInputVars(input.vars, values),
    inputs: values,
  };
}

/**
 * A dry run's view of a named environment's vars: literal bindings and
 * defaults rendered, template bindings left as `{{inputs.NAME}}` (a dry run
 * has no step input). Never throws; a value that doesn't fit is still used.
 */
export function dryRunEnvironmentInputVars<T extends TemplatedVar>(
  environment: ResolvedEnvironmentRefInput,
  vars: readonly T[],
): T[] {
  const named = namedWithContent(environment);
  if (named === null) return [...vars];
  const { values, unrendered } = environmentInputValues({
    inputsSchemaJson: named.content.inputsSchemaJson,
    bindings: named.inputs,
    inputJson: undefined,
  });
  return renderEnvironmentInputVars(vars, values, unrendered);
}
