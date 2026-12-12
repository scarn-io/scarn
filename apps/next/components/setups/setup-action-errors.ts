/**
 * What a refused setup action (Reconfigure, Upgrade, Uninstall) says: its
 * message and, when definitions outside the setup would break, each one.
 */
import { apiErrorCode, apiErrorMeta, parseApiError } from "@/app/_lib/api-error";

export type SetupActionFailure = {
  message: string;
  /** One line per definition outside the setup that uses it. */
  dependents: string[];
};

const DEPENDENT_CODES = new Set([
  "SETUP_REBUILD_BREAKS_DEPENDENTS",
  "SETUP_HAS_DEPENDENTS",
]);

const asRecord = (value: Record<string, unknown> | null | undefined) =>
  value !== null && typeof value === "object" ? value : null;

function dependentLine(value: Record<string, unknown> | null): string | null {
  const dependent = asRecord(value);
  const uses = asRecord(dependent?.["uses"] as Record<string, unknown> | null);
  if (
    typeof dependent?.["definitionKind"] !== "string" ||
    typeof dependent["key"] !== "string"
  ) {
    return null;
  }
  const owner = asRecord(dependent["owner"] as Record<string, unknown> | null);
  const ownedBy =
    owner?.["kind"] === "setup" && typeof owner["key"] === "string"
      ? ` (setup ${owner["key"]})`
      : owner?.["kind"] === "git"
        ? " (in git)"
        : "";
  const usesText =
    typeof uses?.["definitionKind"] === "string" && typeof uses["key"] === "string"
      ? ` uses ${uses["definitionKind"]} ${uses["key"]}`
      : "";
  const reason =
    dependent["reason"] === "archived"
      ? ", which would be archived"
      : dependent["reason"] === undefined
        ? ""
        : ", whose input or result schema would change";
  return `${dependent["definitionKind"]} ${dependent["key"]}${ownedBy}${usesText}${reason}`;
}

/** The failure a setup action's error describes. */
// eslint-disable-next-line local/no-unknown-parameter-type -- a caught error
export function setupActionFailure(error: unknown, fallback: string): SetupActionFailure {
  const message = parseApiError(error, fallback);
  const code = apiErrorCode(error);
  const listed = apiErrorMeta(error)?.["dependents"];
  if (code === undefined || !DEPENDENT_CODES.has(code) || !Array.isArray(listed)) {
    return { message, dependents: [] };
  }
  return {
    message,
    dependents: listed.flatMap((each: Record<string, unknown> | null) => {
      const line = dependentLine(each);
      return line === null ? [] : [line];
    }),
  };
}
