import { describeApiError } from "./cli-api-client";
import { CliError, type CliErrorCode } from "./cli-error";
import { formatStoreRefusal, type StoreErrorBody } from "./store-format";

/**
 * How `scarn store` turns an API result into its data or a {@link CliError}
 * (a refused write lists each failing key and the limit it hit), and checks
 * its whole-number flags.
 */

type ApiResult<T> =
  { data: T; error: undefined } | { data: undefined; error: StoreErrorBody };

function errorCode(body: StoreErrorBody): CliErrorCode {
  if (body.code === "STORE_ENTRY_NOT_FOUND") return "store_entry_not_found";
  const refused =
    (body.failures?.length ?? 0) > 0 ||
    body.status === 402 ||
    body.status === 409 ||
    body.status === 422;
  return refused ? "store_write_refused" : "store_request_failed";
}

export function unwrap<T>(what: string, result: ApiResult<T>): T {
  if (result.error === undefined) return result.data;
  const body = result.error;
  const summary = `Could not ${what}: ${describeApiError(body)}`;
  throw new CliError(
    errorCode(body),
    [summary, ...formatStoreRefusal(body)].join("\n"),
  );
}

export function wholeNumber(
  flag: string,
  value: number | undefined,
  min: number,
): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || value < min) {
    throw new CliError(
      "invalid_usage",
      `--${flag} must be a whole number of at least ${String(min)}, got ${String(value)}.`,
    );
  }
  return value;
}
