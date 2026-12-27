/**
 * Pure logic behind the start dialog's environment field: which default the
 * Task falls back to, the `environment` part of the `POST /api/tasks` body,
 * and where a 422 from that route belongs.
 */
import type { TaskEnvironmentInput } from "@scarn/core/tasks/task/contracts/task-contracts";
import { apiErrorCode, parseApiError } from "@/app/_lib/api-error";

export type StartTaskMode = "step" | "prompt";

export const environmentDefaultLabel = (mode: StartTaskMode): string =>
  mode === "step" ? "Step default" : "Repo default";

/** The `environment` body field; `undefined` when no override is chosen. */
export const buildEnvironmentInput = (
  override: string,
): TaskEnvironmentInput | undefined =>
  override ? { name: override } : undefined;

export type StartTaskErrors = {
  environment?: string;
  general?: string;
};

const ENVIRONMENT_CODES = new Set([
  "ENVIRONMENT_NOT_FOUND",
  "ENVIRONMENT_OVERRIDE_INCOMPATIBLE",
]);

const FALLBACK = "Couldn't start the task.";

/** Places a failed `POST /api/tasks` next to the field it's about. */
export const mapStartTaskError = (
  // eslint-disable-next-line local/no-unknown-parameter-type -- a thrown API error has no static shape
  error: unknown,
): StartTaskErrors => {
  const code = apiErrorCode(error);
  const message = parseApiError(error, FALLBACK);
  if (code !== undefined && ENVIRONMENT_CODES.has(code)) {
    return { environment: message };
  }
  return { general: message };
};
