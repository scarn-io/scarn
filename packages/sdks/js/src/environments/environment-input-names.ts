/**
 * The SDK's copy of the environment input rules its authoring checks need:
 * which names an input may have, which inputs a stored inputs schema
 * declares and requires, and the `{{…}}` tokens in a value. The format
 * itself lives in core's environment slice
 * (`contracts/environment-inputs-schema.ts`), and
 * `packages/core/tests/pipeline-definitions/environment/unit/sdk-input-names-copy.test.ts`
 * runs both copies on the same cases.
 */
import { isSecretLookingEnvName } from "../steps/env";

/** An input's name: what follows `inputs.` in an `{{inputs.NAME}}` token. */
export const ENVIRONMENT_INPUT_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

const isRecord = (
  // eslint-disable-next-line local/no-unknown-parameter-type -- any JSON value
  value: unknown,
): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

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
