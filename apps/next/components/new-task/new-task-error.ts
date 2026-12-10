import { apiErrorCode, parseApiError } from "@/app/_lib/api-error";

const ENVIRONMENT_CODES = new Set([
  "CHAT_CONFIG_ENVIRONMENT_NOT_FOUND",
  "CHAT_CONFIG_BASE_BRANCH_INVALID",
  "ENVIRONMENT_OVERRIDE_INCOMPATIBLE",
]);

/** Why starting a Task failed, in words for the person who tried. */
// eslint-disable-next-line local/no-unknown-parameter-type
export function newTaskError(error: unknown): string {
  const status =
    error !== null && typeof error === "object" && "status" in error
      ? error.status
      : null;
  if (status === 403) {
    return "You don't have permission to start Tasks on this project.";
  }
  const code = apiErrorCode(error);
  if (code !== undefined && ENVIRONMENT_CODES.has(code)) {
    return parseApiError(
      error,
      "Those chat options can't be used here. Pick another environment or base branch.",
    );
  }
  if (status === 422) {
    return "This project has no usable repository, so there is nothing to ask about yet.";
  }
  return parseApiError(error, "Failed to start the Task");
}
