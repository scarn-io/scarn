import {
  apiErrorCode,
  apiErrorMeta,
  apiErrorStatus,
  parseApiError,
} from "@/app/_lib/api-error";
import { formatBytes, formatCount } from "../usage-metric";

export const FILES_REVISION_CONFLICT = "FILES_REVISION_CONFLICT";

const MESSAGES: Record<string, string> = {
  FILES_INVALID_PATH:
    "That path isn't valid. Use letters, digits, `.`, `_`, `-` and spaces between `/`s, and don't end it with `/`.",
  FILES_RESERVED_PATH:
    "Files can't be written under /runs. That folder holds run outputs and is read-only.",
  FILES_NOT_FOUND:
    "That file is gone. Someone may have moved or deleted it; the list now shows what is there.",
  FILES_UPLOAD_NOT_FOUND:
    "The upload expired before it finished. Try uploading again.",
  FILES_SIZE_MISMATCH:
    "The file changed or didn't finish uploading. Try uploading again.",
  FILES_SOURCE_EXPIRED:
    "That run output has expired, so its contents are gone and it can't be saved.",
  FILES_SOURCE_NOT_READY:
    "That bundle isn't finished yet, or failed. Try again once its run has written it.",
};

const numberFromMeta = (
  meta: Record<string, unknown> | undefined,
  name: string,
): number | null => {
  const value = meta?.[name];
  return typeof value === "number" ? value : null;
};

const stringFromMeta = (
  meta: Record<string, unknown> | undefined,
  name: string,
): string | null => {
  const value = meta?.[name];
  return typeof value === "string" ? value : null;
};

/**
 * Whether a refused upload means a file is already at the path: the upload
 * was create-only (`ifRevision: 0`) and found one. `meta.actual` is the
 * revision to overwrite.
 */
export function existingRevision(
  // eslint-disable-next-line local/no-unknown-parameter-type
  error: unknown,
): number | null {
  if (apiErrorCode(error) !== FILES_REVISION_CONFLICT) return null;
  const meta = apiErrorMeta(error);
  if (numberFromMeta(meta, "expected") !== 0) return null;
  return numberFromMeta(meta, "actual");
}

/**
 * A readable message for a refused Files write: a path that is taken or
 * changed, a file or move that is too large, a full project or an org out
 * of storage.
 */
export function filesWriteErrorMessage(
  // eslint-disable-next-line local/no-unknown-parameter-type
  error: unknown,
  fallback: string,
): string {
  const code = apiErrorCode(error);
  const meta = apiErrorMeta(error);
  const current = numberFromMeta(meta, "current");
  const limit = numberFromMeta(meta, "limit");
  const path = stringFromMeta(meta, "path");
  const at = path === null ? "" : ` at ${path}`;

  switch (code) {
    case "FILES_ALREADY_EXISTS":
      return `Something is already${at}. Moving never replaces a file; pick another path, or delete that file first.`;
    case FILES_REVISION_CONFLICT:
      return numberFromMeta(meta, "expected") === 0
        ? `A file is already${at}.`
        : `The file${at} changed since you opened it. The list now shows its latest version; check it before you try again.`;
    case "FILES_FILE_TOO_LARGE":
      return `That file is too large${limit === null ? "" : `. A file can be at most ${formatBytes(limit)}`}.`;
    case "FILES_MOVE_TOO_LARGE":
      return `That folder holds too many files to move at once${limit === null ? "" : ` (at most ${formatCount(limit)})`}. Move its subfolders one at a time.`;
    case "FILES_PROJECT_FULL": {
      const usage =
        current !== null && limit !== null
          ? ` (${formatCount(current)} of ${formatCount(limit)} files)`
          : "";
      return `This project holds as many files as your plan allows${usage}. Delete files you no longer need, or upgrade your plan.`;
    }
  }
  if (
    code === "USAGE_LIMIT_EXCEEDED_STORAGE" ||
    (apiErrorStatus(error) === 402 && code?.startsWith("USAGE_LIMIT"))
  ) {
    const usage =
      current !== null && limit !== null
        ? ` (${formatBytes(current)} of ${formatBytes(limit)} used)`
        : "";
    return `Your organization is out of storage${usage}. Delete files you no longer need, or upgrade your plan.`;
  }
  if (code && MESSAGES[code]) return MESSAGES[code];
  return parseApiError(error, fallback);
}
