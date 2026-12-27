import type { StepDefinitionContract } from "@scarn/api/frontend-contracts";
import {
  summarizeStep,
  type StepSummaryBody,
} from "@scarn/sdk/contracts/pipeline-document";
import type { Grant } from "@scarn/sdk/definitions/steps";

/** Each step key's highest active version. */
function latestActiveByKey(
  definitions: readonly StepDefinitionContract[],
): Map<string, StepDefinitionContract> {
  const latest = new Map<string, StepDefinitionContract>();
  for (const definition of definitions) {
    if (definition.status !== "active") continue;
    const current = latest.get(definition.key);
    if (!current || definition.version > current.version) {
      latest.set(definition.key, definition);
    }
  }
  return latest;
}

/** Each step key's work item grants, from its highest active version. */
export function stepGrantsByKey(
  definitions: readonly StepDefinitionContract[],
): ReadonlyMap<string, readonly Grant[]> {
  return new Map(
    [...latestActiveByKey(definitions)].map(([key, definition]) => [
      key,
      definition.grants.filter(
        (grant): grant is Grant => grant.resource === "workItem",
      ),
    ]),
  );
}

/**
 * Each step key's card-footer summary, from its highest active version. A
 * named environment stays unresolved (`runtime: null`).
 */
export function stepSummariesByKey(
  definitions: readonly StepDefinitionContract[],
): ReadonlyMap<string, StepSummaryBody> {
  return new Map(
    [...latestActiveByKey(definitions)].map(([key, definition]) => [
      key,
      summarizeStep(definition),
    ]),
  );
}
