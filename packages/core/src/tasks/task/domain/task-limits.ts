import { CoreValidationError } from "@scarn/core/lib/errors";

export const positiveIntegerOrNull = (
  value: number | null,
  field: string,
  code: string,
): number | null => {
  if (value !== null && (!Number.isInteger(value) || value <= 0)) {
    throw new CoreValidationError(
      `Task ${field} must be a positive integer`,
      code,
    );
  }
  return value;
};
