import {
  apiErrorCode,
  apiErrorFailures,
  apiErrorMeta,
  apiErrorStatus,
  parseApiError,
} from "@/app/_lib/api-error";
import { formatBytes, formatCount } from "./usage-metric";

export const STORE_VERSION_CONFLICT = "STORE_VERSION_CONFLICT";

const FAILURE_MESSAGES: Record<string, string> = {
  STORE_VERSION_CONFLICT:
    "This entry changed since you opened it. The table now shows its latest version; open it again to see it before you change it.",
  STORE_VALUE_TOO_LARGE:
    "The value is too large. A value can be at most 64 KiB of JSON.",
  STORE_VALUE_LOOKS_LIKE_SECRET:
    "The value looks like a credential (an API key or token). Save credentials as project secrets instead.",
  STORE_KEY_INVALID: "The key isn't valid.",
  STORE_TTL_INVALID: "The expiry isn't valid.",
};

const numberFromMeta = (
  meta: Record<string, unknown> | undefined,
  name: string,
): number | null => {
  const value = meta?.[name];
  return typeof value === "number" ? value : null;
};

/**
 * A readable message for a refused store write: a version conflict, a value
 * the store won't keep, a full project or an org out of storage.
 */
export function storeWriteErrorMessage(
  // eslint-disable-next-line local/no-unknown-parameter-type
  error: unknown,
  fallback: string,
): string {
  const code = apiErrorCode(error);
  const meta = apiErrorMeta(error);
  const current = numberFromMeta(meta, "current");
  const limit = numberFromMeta(meta, "limit");

  if (code === "STORE_PROJECT_FULL") {
    const usage =
      current !== null && limit !== null
        ? ` (${formatCount(current)} of ${formatCount(limit)} entries)`
        : "";
    return `This project's store is full${usage}. Delete entries you no longer need, or upgrade your plan.`;
  }
  if (
    code === "USAGE_LIMIT_EXCEEDED_STORAGE" ||
    (apiErrorStatus(error) === 402 && code?.startsWith("USAGE_LIMIT"))
  ) {
    const usage =
      current !== null && limit !== null
        ? ` (${formatBytes(current)} of ${formatBytes(limit)} used)`
        : "";
    return `Your organization is out of storage${usage}. Delete artifacts or store entries you no longer need, or upgrade your plan.`;
  }

  const failureMessages = [
    ...new Set(
      apiErrorFailures(error).map(
        (failure) => FAILURE_MESSAGES[failure.code] ?? null,
      ),
    ),
  ].filter((message): message is string => message !== null);
  if (failureMessages.length > 0) return failureMessages.join(" ");

  if (code && FAILURE_MESSAGES[code]) return FAILURE_MESSAGES[code];
  return parseApiError(error, fallback);
}
