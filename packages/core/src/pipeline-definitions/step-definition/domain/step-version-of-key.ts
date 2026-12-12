import type { StepDefinitionEntity } from "./step-definition-entity";

/**
 * The version that stands for each key: its highest-numbered `active`
 * version, or its highest-numbered version when none is active. Sorted by key.
 */
export const currentVersionPerKey = (
  steps: readonly StepDefinitionEntity[],
): StepDefinitionEntity[] => {
  const current = new Map<string, StepDefinitionEntity>();
  for (const step of steps) {
    const held = current.get(step.key);
    if (!held || outranks(step, held)) {
      current.set(step.key, step);
    }
  }
  return [...current.values()].sort((a, b) =>
    a.key < b.key ? -1 : a.key > b.key ? 1 : 0,
  );
};

const outranks = (
  step: StepDefinitionEntity,
  held: StepDefinitionEntity,
): boolean => {
  const stepActive = step.status === "active";
  const heldActive = held.status === "active";
  if (stepActive !== heldActive) {
    return stepActive;
  }
  return step.version > held.version;
};
