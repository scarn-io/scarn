/**
 * The environment format checks for steps collected offline (the local
 * studio), where no server checks them: a named environment's name, an
 * inline environment's runtime and its env vars. Each problem names the step
 * and the field, as `validateDefinitionSpecs` reports its own checks.
 */
import type { StepDefinitionSpec } from "@scarn/sdk/steps";
import type { DefinitionValidationIssue } from "@scarn/sdk/validation";
import { envVarsSchema } from "./env-vars";
import {
  environmentNameSchema,
  environmentRuntimeSchema,
} from "./environment-runtime";

const pathSuffix = (path: readonly PropertyKey[]): string =>
  path.length > 0 ? `.${path.map(String).join(".")}` : "";

function runtimeIssues(step: StepDefinitionSpec): DefinitionValidationIssue[] {
  const environment = step.environment;
  if (environment?.kind === "named") {
    const result = environmentNameSchema.safeParse(environment.name);
    return result.success
      ? []
      : result.error.issues.map((issue) => ({
          check: "runtime",
          severity: "error",
          message: `Step "${step.key}" environment.name: ${issue.message}`,
        }));
  }
  if (environment?.kind !== "inline" || environment.runtime === undefined) {
    return [];
  }
  const result = environmentRuntimeSchema.safeParse(environment.runtime);
  return result.success
    ? []
    : result.error.issues.map((issue) => ({
        check: "runtime",
        severity: "error",
        message: `Step "${step.key}" environment.runtime${pathSuffix(issue.path)}: ${issue.message}`,
      }));
}

function envVarIssues(step: StepDefinitionSpec): DefinitionValidationIssue[] {
  const envJson =
    step.environment?.kind === "inline" ? step.environment.envJson : null;
  if (!envJson) return [];
  const result = envVarsSchema.safeParse(envJson);
  if (result.success) return [];
  return result.error.issues.map((issue) => {
    const [index, ...field] = issue.path;
    const entry = typeof index === "number" ? envJson[index] : undefined;
    const where =
      typeof index === "number" && entry
        ? `Step "${step.key}" env var #${String(index + 1)} ("${entry.name}")`
        : `Step "${step.key}" env`;
    const fieldLabel =
      field.length > 0 ? ` ${field.map(String).join(".")}` : "";
    return {
      check: "env-var",
      severity: "error",
      message: `${where}${fieldLabel}: ${issue.message}`,
    };
  });
}

/** Every environment format problem in `steps`, step by step. */
export function checkStepEnvironmentFormats(
  steps: readonly StepDefinitionSpec[],
): DefinitionValidationIssue[] {
  return steps.flatMap((step) => [
    ...runtimeIssues(step),
    ...envVarIssues(step),
  ]);
}
