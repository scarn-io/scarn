import type { StepDefinitionSpec } from "../steps/define-step";
import type { DefinitionValidationIssue } from "./validation-issue";

/**
 * Rejects host and image runtimes for code steps, which need a container the
 * worker builds. The runtime's format is checked by the server at push.
 */
export function checkRuntime(
  steps: readonly StepDefinitionSpec[],
): DefinitionValidationIssue[] {
  const issues: DefinitionValidationIssue[] = [];

  for (const step of steps) {
    if (step.environment?.kind !== "inline") continue;
    const runtime = step.environment.runtime;
    if (runtime === undefined) continue;
    if (step.kind === "code" && runtime.kind === "host") {
      issues.push({
        check: "runtime",
        severity: "error",
        message: `Step "${step.key}": code steps need a container, so Runtime.host() is not supported for defineCodeStep. Use Runtime.managed.<id>() or Runtime.devcontainer(), or drop the runtime.`,
      });
    }
    if (step.kind === "code" && runtime.kind === "image") {
      issues.push({
        check: "runtime",
        severity: "error",
        message: `Step "${step.key}": code steps need a container the worker builds, so an image runtime is not supported for defineCodeStep. Use Runtime.managed.<id>() or Runtime.devcontainer(), or drop the runtime.`,
      });
    }
  }

  return issues;
}
