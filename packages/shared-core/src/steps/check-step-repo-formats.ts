/**
 * The repository-access format checks for steps collected offline (the
 * local studio), where no server checks them. Each problem names the step
 * and the field, as `validateDefinitionSpecs` reports its own checks.
 */
import type { StepDefinitionSpec } from "@scarn/sdk/steps";
import type { DefinitionValidationIssue } from "@scarn/sdk/validation";
import { repoConfigInputSchema } from "./repo-config";

function stepIssues(step: StepDefinitionSpec): DefinitionValidationIssue[] {
  if (!step.repo) return [];
  const result = repoConfigInputSchema.safeParse(step.repo);
  if (result.success) return [];
  return result.error.issues.map((issue) => {
    const field = issue.path.map(String).join(".");
    return {
      check: "repo",
      severity: "error",
      message: `Step "${step.key}" repo${field ? ` ${field}` : ""}: ${issue.message}`,
    };
  });
}

/** Every repository-access format problem in `steps`, step by step. */
export function checkStepRepoFormats(
  steps: readonly StepDefinitionSpec[],
): DefinitionValidationIssue[] {
  return steps.flatMap(stepIssues);
}
