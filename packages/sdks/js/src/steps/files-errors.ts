/**
 * The error a code step's `context.files` calls throw. It is a `StepError`
 * with a built-in name, so an uncaught one fails the Task in a way a
 * pipeline's `retry` and `catch` can match; `code` tells refusals apart.
 */
import { StepError } from "./step-error";

/**
 * A files call was refused or couldn't be served, and nothing was changed.
 *
 * - `code` is the API's code, such as `FILES_ALREADY_EXISTS`,
 *   `FILES_REVISION_CONFLICT`, `FILES_NOT_FOUND`, `FILES_GRANT_MISSING`,
 *   `FILES_FILE_TOO_LARGE`, `FILES_PROJECT_FULL` or
 *   `USAGE_LIMIT_EXCEEDED_STORAGE`; `FILES_UNAVAILABLE` when the bridge or
 *   the API couldn't be reached, and `FILES_INVALID_ARGUMENTS` for arguments
 *   rejected before sending.
 * - `current` and `limit` are set for usage refusals (`limit` alone for
 *   `FILES_RUN_CALL_LIMIT`, `FILES_FILE_TOO_LARGE` and
 *   `FILES_MOVE_TOO_LARGE`).
 */
export class FilesError extends StepError<"Scarn.StepFailed"> {
  declare readonly code: string;
  readonly current: number | undefined;
  readonly limit: number | undefined;

  constructor(
    message: string,
    code: string,
    details: { current?: number; limit?: number } = {},
  ) {
    super("Scarn.StepFailed", message, { code });
    this.current = details.current;
    this.limit = details.limit;
  }
}

export const FILES_UNAVAILABLE = "FILES_UNAVAILABLE";
export const FILES_INVALID_ARGUMENTS = "FILES_INVALID_ARGUMENTS";
