/**
 * The error a code step's `context.store` calls throw. It is a `StepError`
 * with a built-in name, so an uncaught one fails the Task in a way a
 * pipeline's `retry` and `catch` can match; `code` tells refusals apart.
 */
import type { StoreWriteFailure } from "../../contracts/step-bridge";
import { StepError } from "./step-error";

/**
 * A store call was refused or couldn't be served, and nothing was written.
 *
 * - `code` is the API's code, such as `STORE_VERSION_CONFLICT`,
 *   `STORE_VALUE_TOO_LARGE`, `STORE_GRANT_MISSING`, `STORE_PROJECT_FULL` or
 *   `USAGE_LIMIT_EXCEEDED_STORAGE`; `STORE_UNAVAILABLE` when the bridge or
 *   the API couldn't be reached, and `STORE_INVALID_ARGUMENTS` for arguments
 *   rejected before sending.
 * - `failures` lists each refused write of an `apply` (one for `set` and
 *   `delete`), empty otherwise.
 * - `current` and `limit` are set for usage refusals (`limit` alone for
 *   `STORE_RUN_CALL_LIMIT`).
 */
export class StoreError extends StepError<"Scarn.StepFailed"> {
  declare readonly code: string;
  readonly failures: readonly StoreWriteFailure[];
  readonly current: number | undefined;
  readonly limit: number | undefined;

  constructor(
    message: string,
    code: string,
    details: {
      failures?: readonly StoreWriteFailure[];
      current?: number;
      limit?: number;
    } = {},
  ) {
    super("Scarn.StepFailed", message, { code });
    this.failures = details.failures ?? [];
    this.current = details.current;
    this.limit = details.limit;
  }
}

export const STORE_UNAVAILABLE = "STORE_UNAVAILABLE";
export const STORE_INVALID_ARGUMENTS = "STORE_INVALID_ARGUMENTS";
