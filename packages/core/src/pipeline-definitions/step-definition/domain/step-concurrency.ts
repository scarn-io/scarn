import { CoreValidationError } from "@scarn/core/lib/errors";

/**
 * A step's concurrency limit. `per` is set only for a project-wide limit;
 * omitted means per work item.
 */
export type StepConcurrency = {
  max: number;
  waiting: number;
  per?: "workItem" | "project" | undefined;
};

/** How many named groups one step version may join, besides its own. */
export const MAX_STEP_CONCURRENCY_GROUPS = 2;

/** A copy of `concurrency`, keeping `per` only when it's `project`. */
export const copyStepConcurrency = (
  concurrency: StepConcurrency | null,
): StepConcurrency | null =>
  concurrency
    ? {
        max: concurrency.max,
        waiting: concurrency.waiting,
        ...(concurrency.per === "project" ? { per: "project" as const } : {}),
      }
    : null;

/** The `per` of a step's group: per work item unless the limit says `project`. */
export const stepConcurrencyPer = (
  concurrency: StepConcurrency | null,
): "workItem" | "project" =>
  concurrency?.per === "project" ? "project" : "workItem";

/** The `{ max, waiting }` of a step's limit, without its `per`. */
export const stepConcurrencyLimit = (
  concurrency: StepConcurrency | null,
): { max: number; waiting: number } | null =>
  concurrency ? { max: concurrency.max, waiting: concurrency.waiting } : null;

/**
 * Applies the write rules to a step's own limit (`max ≥ 1`, `waiting ≥ 0`,
 * integers) and its named groups (non-empty keys, no duplicates, at most
 * {@link MAX_STEP_CONCURRENCY_GROUPS}). That each named group exists is the
 * publish use case's check (`assertNamedConcurrencyGroupsExist`).
 */
export const validatedStepConcurrency = (
  concurrency: StepConcurrency | null,
  concurrencyGroups: readonly string[],
): { concurrency: StepConcurrency | null; concurrencyGroups: string[] } => {
  const copied = copyStepConcurrency(concurrency);
  if (copied !== null) {
    if (!Number.isInteger(copied.max) || copied.max < 1) {
      throw new CoreValidationError(
        "Step definition concurrency max must be an integer of at least 1",
        "STEP_DEFINITION_CONCURRENCY_MAX_INVALID",
      );
    }
    if (!Number.isInteger(copied.waiting) || copied.waiting < 0) {
      throw new CoreValidationError(
        "Step definition concurrency waiting must be a non-negative integer",
        "STEP_DEFINITION_CONCURRENCY_WAITING_INVALID",
      );
    }
  }
  const groups = concurrencyGroups.map((key) => key.trim());
  if (groups.some((key) => !key)) {
    throw new CoreValidationError(
      "Step definition concurrency group keys must not be empty",
      "STEP_DEFINITION_CONCURRENCY_GROUP_KEY_REQUIRED",
    );
  }
  if (new Set(groups).size !== groups.length) {
    throw new CoreValidationError(
      "Step definition concurrency groups must not repeat a group",
      "STEP_DEFINITION_CONCURRENCY_GROUPS_NOT_UNIQUE",
    );
  }
  if (groups.length > MAX_STEP_CONCURRENCY_GROUPS) {
    throw new CoreValidationError(
      `A step can join at most ${String(MAX_STEP_CONCURRENCY_GROUPS)} named concurrency groups; it names ${String(groups.length)}`,
      "CONCURRENCY_GROUP_LIMIT_EXCEEDED",
      { concurrencyGroups: groups, max: MAX_STEP_CONCURRENCY_GROUPS },
    );
  }
  return { concurrency: copied, concurrencyGroups: groups };
};
