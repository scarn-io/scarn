import type { ResolvedEnvironment } from "@scarn/sdk/environment";
import { isMaskedEnvVar, type EnvVarSpec } from "@scarn/sdk/env-vars";
import { MissingStepEnvError } from "./resolve-step-env";

/**
 * A step's prompt or MCP tool args read `{{env.X}}` tokens, which render
 * against the non-secret vars of the environment the Task runs in. A token
 * naming a var that environment doesn't provide (undeclared, or secret)
 * would render empty, so the step fails before it starts instead. This is
 * the one place every path meets: a step's own environment, a pipeline
 * node's override and a Task's `environment.name`. A declared non-secret
 * var that is optional and unset still renders empty.
 */

const TOKEN_PATTERN = /\{\{([^}]+)\}\}/g;

// eslint-disable-next-line local/no-unknown-parameter-type -- any JSON value
function templateStrings(template: unknown): string[] {
  if (typeof template === "string") return [template];
  if (Array.isArray(template)) return template.flatMap(templateStrings);
  if (template !== null && typeof template === "object") {
    return Object.values(template).flatMap(templateStrings);
  }
  return [];
}

/**
 * The `{{env.X}}` names in `template` the environment doesn't provide, in
 * order of first appearance. `envVars` are the environment's declared vars;
 * `promptEnv` the non-secret values resolved for the step, which include
 * those its MCP servers declare.
 */
export function missingTemplateEnvNames(
  // eslint-disable-next-line local/no-unknown-parameter-type -- a prompt string or args JSON
  template: unknown,
  envVars: readonly EnvVarSpec[],
  promptEnv: Readonly<Record<string, string>>,
): string[] {
  const provided = (name: string) =>
    Object.hasOwn(promptEnv, name) ||
    envVars.some((entry) => entry.name === name && !isMaskedEnvVar(entry));
  const missing = new Set<string>();
  for (const text of templateStrings(template)) {
    for (const match of text.matchAll(TOKEN_PATTERN)) {
      const [root, name, ...rest] = (match[1] ?? "").trim().split(".");
      if (root !== "env" || name === undefined || rest.length > 0) continue;
      if (!provided(name)) missing.add(name);
    }
  }
  return [...missing];
}

/** `environment staging`, or undefined for an inline or repo-default one. */
export function environmentLabel(
  environment: Pick<ResolvedEnvironment, "source" | "name">,
): string | undefined {
  return environment.source === "named" && environment.name !== undefined
    ? `environment ${environment.name}`
    : undefined;
}

/** A prompt or args `{{env.X}}` token names a var the Task's environment doesn't provide. */
export class TemplateEnvUndeclaredError extends MissingStepEnvError {
  constructor(
    missing: readonly string[],
    where: "prompt" | "MCP tool args",
    environmentLabel?: string,
  ) {
    super(missing);
    this.message = `The step's ${where} read ${missing.map((name) => `{{env.${name}}}`).join(", ")}, which ${environmentLabel ?? "the environment the Task runs in"} does not declare as a non-secret var. Declare ${missing.length === 1 ? "it" : "them"} in that environment's vars.`;
    this.name = "TemplateEnvUndeclaredError";
  }
}

/** Throws {@link TemplateEnvUndeclaredError} when `template` reads a var the environment doesn't provide. */
export function assertTemplateEnvProvided(input: {
  template: unknown;
  envVars: readonly EnvVarSpec[];
  promptEnv: Readonly<Record<string, string>>;
  where: "prompt" | "MCP tool args";
  environmentLabel?: string | undefined;
}): void {
  const missing = missingTemplateEnvNames(
    input.template,
    input.envVars,
    input.promptEnv,
  );
  if (missing.length > 0) {
    throw new TemplateEnvUndeclaredError(
      missing,
      input.where,
      input.environmentLabel,
    );
  }
}
