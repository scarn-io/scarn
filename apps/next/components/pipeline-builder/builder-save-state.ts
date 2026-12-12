/**
 * The builder's Save states, and what a failed draft or Save means: a key
 * clash to rename, keys a setup can't take, or another error.
 */
import {
  apiErrorCode,
  apiErrorMeta,
  apiErrorStatus,
  parseApiError,
} from "@/app/_lib/api-error";
import { isBundlePartKind, type BundlePartKind } from "./rename-bundle-key";

/** What Save left in place: the pipeline, whether the automation is on, the drafts' warnings and the setup that owns them. */
export type BuilderSaveResult = {
  pipeline: { id: string } | null;
  automation: { enabled: boolean } | null;
  warnings: string[];
  setup: { key: string } | null;
};

/** A key Save would make the setup's that git or another setup already owns. */
export type BuilderKeyClash = {
  definitionKind: string;
  key: string;
  owner: { kind: "git" } | { kind: "setup"; key: string };
};

export type BuilderSaveState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "conflict"; kind: BundlePartKind; key: string; message: string }
  | {
      status: "keyTaken";
      baseKey: string;
      clashes: BuilderKeyClash[];
      suggestedBaseKey: string | null;
    }
  | { status: "error"; message: string }
  | { status: "saved"; result: BuilderSaveResult };

// eslint-disable-next-line local/no-unknown-parameter-type -- an API problem's meta
function isKeyClash(value: unknown): value is BuilderKeyClash {
  if (value === null || typeof value !== "object") return false;
  const clash = value as Record<string, unknown>;
  const owner = clash["owner"] as Record<string, unknown> | null | undefined;
  return (
    typeof clash["definitionKind"] === "string" &&
    typeof clash["key"] === "string" &&
    (owner?.["kind"] === "git" ||
      (owner?.["kind"] === "setup" && typeof owner["key"] === "string"))
  );
}

// eslint-disable-next-line local/no-unknown-parameter-type -- a caught error
export function failedState(error: unknown): BuilderSaveState {
  const meta = apiErrorMeta(error);
  if (
    apiErrorStatus(error) === 409 &&
    apiErrorCode(error) === "SETUP_KEY_TAKEN" &&
    typeof meta?.["baseKey"] === "string" &&
    Array.isArray(meta["clashes"])
  ) {
    const suggested = meta["suggestedBaseKey"];
    return {
      status: "keyTaken",
      baseKey: meta["baseKey"],
      clashes: meta["clashes"].filter(isKeyClash),
      suggestedBaseKey: typeof suggested === "string" ? suggested : null,
    };
  }
  const kind = meta?.["kind"];
  const key = meta?.["key"];
  if (
    apiErrorStatus(error) === 409 &&
    apiErrorCode(error)?.endsWith("_EXISTS") === true &&
    typeof kind === "string" &&
    isBundlePartKind(kind) &&
    typeof key === "string"
  ) {
    return {
      status: "conflict",
      kind,
      key,
      message: parseApiError(
        error,
        `A ${kind} called ${key} already exists. Rename this one?`,
      ),
    };
  }
  return {
    status: "error",
    message: parseApiError(error, "Couldn't save. Try again."),
  };
}

/** What a failed draft or Save says: a key clash, a stale base, or another error. */
// eslint-disable-next-line local/no-unknown-parameter-type -- a caught error
export function saveFailureMessage(error: unknown): string {
  const failed = failedState(error);
  if (failed.status === "conflict" || failed.status === "error") {
    return failed.message;
  }
  return parseApiError(error, "Couldn't save. Try again.");
}
