import { CoreValidationError } from "@scarn/core/lib/errors";
import type { RetryPolicyEntry } from "@scarn/core/tasks/task/domain/retry-decision";
import { BUILT_IN_ERRORS } from "@scarn/sdk/contracts/pipeline-document";

/** Write rules for a step definition's declared errors and retry policy. */

export const assertUniqueErrorNames = (values: readonly string[]) => {
  if (new Set(values).size !== values.length) {
    throw new CoreValidationError(
      "Step definition error names must be unique",
      "STEP_DEFINITION_ERROR_NAMES_NOT_UNIQUE",
    );
  }
};

export const assertRetryPolicy = (
  retry: readonly RetryPolicyEntry[],
  declared: readonly string[],
) => {
  const known = new Set<string>([...BUILT_IN_ERRORS, ...declared]);
  for (const entry of retry) {
    if (entry.on.length === 0 || entry.on.some((name) => !name.trim())) {
      throw new CoreValidationError(
        "Step definition retry entries must name at least one error",
        "STEP_DEFINITION_RETRY_ON_REQUIRED",
      );
    }
    if (!Number.isInteger(entry.maxAttempts) || entry.maxAttempts <= 0) {
      throw new CoreValidationError(
        "Step definition retry maxAttempts must be a positive integer",
        "STEP_DEFINITION_RETRY_MAX_ATTEMPTS_INVALID",
      );
    }
    const unknown = entry.on.find((name) => !known.has(name));
    if (unknown !== undefined) {
      throw new CoreValidationError(
        `Step definition retry names "${unknown}", which is neither a built-in error nor one the step declares`,
        "STEP_DEFINITION_RETRY_UNKNOWN_ERROR",
      );
    }
  }
};
