import { CoreValidationError } from "@scarn/core/lib/errors";
import type { TaskRunEntityBaseProps } from "./task-run-entity-base";

const POSITIVE_INTEGER_FIELDS = [
  ["executionTimeoutSeconds", "Task", "TASK_TIMEOUT_INVALID"],
  ["heartbeatSeconds", "Task", "TASK_HEARTBEAT_INVALID"],
  ["turn", "TaskRun", "TASK_RUN_TURN_INVALID"],
  ["attempt", "TaskRun", "TASK_RUN_ATTEMPT_INVALID"],
] as const;

/** Throws unless each of these props that is set is a positive integer. */
export const assertPositiveIntegers = (props: TaskRunEntityBaseProps): void => {
  for (const [field, owner, code] of POSITIVE_INTEGER_FIELDS) {
    const value = props[field];
    if (value != null && (!Number.isInteger(value) || value <= 0)) {
      throw new CoreValidationError(
        `${owner} ${field} must be a positive integer`,
        code,
      );
    }
  }
};
