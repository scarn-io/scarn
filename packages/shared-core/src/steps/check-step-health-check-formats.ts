/**
 * The health-check format checks for steps collected offline (the local
 * studio), where no server checks them. Each problem names the step and the
 * check, as `validateDefinitionSpecs` reports its own checks.
 */
import type { StepDefinitionSpec } from "@scarn/sdk/steps";
import type { DefinitionValidationIssue } from "@scarn/sdk/validation";
import { healthCheckSchema } from "./health-checks";

const pathSuffix = (path: readonly PropertyKey[]): string =>
  path.length > 0 ? ` ${path.map(String).join(".")}` : "";

function stepIssues(step: StepDefinitionSpec): DefinitionValidationIssue[] {
  return (step.healthChecksJson ?? []).flatMap((check, index) => {
    const result = healthCheckSchema.safeParse(check);
    if (result.success) return [];
    return result.error.issues.map((issue) => ({
      check: "health-check",
      severity: "error",
      message: `Step "${step.key}" health check #${String(index + 1)}${pathSuffix(issue.path)}: ${issue.message}`,
    }));
  });
}

/** Every health-check format problem in `steps`, step by step. */
export function checkStepHealthCheckFormats(
  steps: readonly StepDefinitionSpec[],
): DefinitionValidationIssue[] {
  return steps.flatMap(stepIssues);
}
