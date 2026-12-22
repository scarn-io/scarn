import type {
  StepBridgeErrorResponse,
  StoreWriteFailure,
} from "@scarn/sdk/contracts/step-bridge";
import type { TaskRunWorkItemsApiResponse } from "../../../work/task-run/contracts/process-project-work-types";
import { formatCallDuration } from "../../../work/task-run/application/mcp-tool-step-observability";

/**
 * Relays one step-bridge call to the API (ADR 0018) and logs one line for it:
 *
 *   - a 2xx answer becomes a 200 with the API's body unchanged;
 *   - any other answer keeps the API's status, with its `code`, `meta` and
 *     a store `apply`'s `failures`;
 *   - an API that can't be reached is a 502.
 */

export type StepBridgeRelayResult = {
  status: number;
  /** The API's 2xx body as is, or a `StepBridgeErrorResponse`. */
  body: object;
};

export async function relayToApi(input: {
  /** The log line's prefix and call, e.g. `work-items: upsert 3`. */
  label: string;
  call: () => Promise<TaskRunWorkItemsApiResponse>;
  /** Summarises the API's 2xx body for the log line; never item content. */
  describe: (body: object) => string;
  log: (message: string) => void;
  now: () => number;
}): Promise<StepBridgeRelayResult> {
  const startedAt = input.now();
  const elapsed = () => formatCallDuration(input.now() - startedAt);
  let response: TaskRunWorkItemsApiResponse;
  try {
    response = await input.call();
  } catch {
    input.log(`${input.label} failed in ${elapsed()} (API unreachable)`);
    return {
      status: 502,
      body: { error: "The worker couldn't reach the Scarn API" },
    };
  }
  if (response.status >= 200 && response.status < 300) {
    const body = response.body as object;
    input.log(`${input.label} ${input.describe(body)} in ${elapsed()}`);
    return { status: 200, body };
  }
  const error = apiError(response);
  input.log(
    `${input.label} failed in ${elapsed()} (HTTP ${String(response.status)}${error.code ? ` ${error.code}` : ""})`,
  );
  return { status: response.status, body: error };
}

/** The API's problem body as a bridge error: its `detail` (or `title`), `code`, `failures` and `meta`. */
function apiError(
  response: TaskRunWorkItemsApiResponse,
): StepBridgeErrorResponse {
  const problem =
    typeof response.body === "object" && response.body !== null
      ? (response.body as Record<string, unknown>)
      : {};
  const message =
    stringField(problem, "detail") ??
    stringField(problem, "title") ??
    `The Scarn API answered HTTP ${String(response.status)}`;
  const code = stringField(problem, "code");
  const meta = problem["meta"];
  const failures = storeFailures(problem["failures"]);
  return {
    error: message,
    ...(code === undefined ? {} : { code }),
    ...(failures === undefined ? {} : { failures }),
    ...(typeof meta === "object" && meta !== null && !Array.isArray(meta)
      ? { meta: meta as Record<string, unknown> }
      : {}),
  };
}

function storeFailures(
  // eslint-disable-next-line local/no-unknown-parameter-type -- reads an untyped API problem body
  value: unknown,
): StoreWriteFailure[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items: unknown[] = value;
  const failures = items.flatMap((each) => {
    if (typeof each !== "object" || each === null) return [];
    const record = each as Record<string, unknown>;
    const key = record["key"];
    const code = record["code"];
    return typeof key === "string" && typeof code === "string"
      ? [{ key, code }]
      : [];
  });
  return failures;
}

function stringField(
  record: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = record[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}
