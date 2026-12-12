import { apiErrorCode, apiErrorMeta, apiErrorStatus } from "@/app/_lib/api-error";

/** One reason a library pick's options were refused, at a dotted path ("" for the whole). */
export type LibraryOptionsIssue = { path: string; message: string };

/** The issues of a 422 `LIBRARY_OPTIONS_INVALID`; null for any other error. */
// eslint-disable-next-line local/no-unknown-parameter-type -- a caught error
export function libraryOptionsIssues(error: unknown): LibraryOptionsIssue[] | null {
  if (
    apiErrorStatus(error) !== 422 ||
    apiErrorCode(error) !== "LIBRARY_OPTIONS_INVALID"
  ) {
    return null;
  }
  const issues = apiErrorMeta(error)?.["issues"];
  if (!Array.isArray(issues)) return [];
  return issues.flatMap((issue: Record<string, unknown> | null) =>
    issue !== null &&
    typeof issue === "object" &&
    typeof issue["path"] === "string" &&
    typeof issue["message"] === "string"
      ? [{ path: issue["path"], message: issue["message"] }]
      : [],
  );
}
