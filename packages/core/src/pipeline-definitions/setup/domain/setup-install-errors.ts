import { CoreError } from "@scarn/core/lib/errors";
import type { SetupDefinitionKind } from "../contracts/setup-terms";

/** Who holds a key an install wants: definitions pushed from git, or a setup. */
export type SetupKeyClashOwner = { kind: "git" } | { kind: "setup"; key: string };

/**
 * A key an install would write that the project already uses. `setup` is
 * the base key itself, taken by another live setup.
 */
export type SetupKeyClash = {
  definitionKind: SetupDefinitionKind | "setup";
  key: string;
  owner: SetupKeyClashOwner;
};

const ownerText = (owner: SetupKeyClashOwner) =>
  owner.kind === "git" ? "git" : `setup ${owner.key}`;

/**
 * Installing, or saving a builder session as a custom setup, would write
 * keys the project already uses (setups-and-library decisions 16 and 35): a
 * setup never takes a key from git or from another setup. Nothing is
 * written; `suggestedBaseKey` is the next base key whose keys are all free,
 * or null when none was found.
 */
export class SetupKeyTakenError extends CoreError {
  constructor(
    baseKey: string,
    clashes: readonly SetupKeyClash[],
    suggestedBaseKey: string | null,
    action: "install" | "save" = "install",
  ) {
    const named = clashes
      .map(
        (clash) =>
          `${clash.definitionKind} ${clash.key} (owned by ${ownerText(clash.owner)})`,
      )
      .join(", ");
    super({
      code: "SETUP_KEY_TAKEN",
      message: `${action === "install" ? "Installing" : "Saving"} as ${baseKey} would reuse keys the project already has: ${named}.${
        suggestedBaseKey === null ? "" : ` Try ${suggestedBaseKey}.`
      }`,
      status: 409,
      meta: { baseKey, clashes, suggestedBaseKey },
    });
  }
}

/**
 * Installing turns a setup on, so its automation must be a project
 * automation; a work-item automation runs where it's attached.
 */
export class SetupAutomationNotProjectScopeError extends CoreError {
  constructor(entryRef: string, key: string) {
    super({
      code: "SETUP_AUTOMATION_NOT_PROJECT_SCOPE",
      message: `${entryRef} has a work-item automation (${key}), which can't be installed and turned on. Attach it to a work item instead.`,
      status: 422,
      meta: { entryRef, kind: "automation", key },
    });
  }
}

/** The entry's options don't fit its schema, or its build failed with them. */
export class LibraryOptionsInvalidError extends CoreError {
  constructor(
    entryRef: string,
    issues: readonly { path: string; message: string }[],
  ) {
    super({
      code: "LIBRARY_OPTIONS_INVALID",
      message: `Options for ${entryRef} are invalid: ${issues
        .map((issue) => (issue.path ? `${issue.path}: ${issue.message}` : issue.message))
        .join("; ")}`,
      status: 422,
      meta: { entryRef, issues },
    });
  }
}

/**
 * The entry has code steps, which run from the published `@scarn/sdk`, but
 * the server doesn't know that package's integrity, so it can't write their
 * package entrypoints.
 */
export class LibraryPackageUnavailableError extends CoreError {
  constructor(entryRef: string, version: string) {
    super({
      code: "LIBRARY_PACKAGE_UNAVAILABLE",
      message: `${entryRef} has code steps, which run from the published @scarn/sdk@${version}, and this server doesn't know that package's integrity. Install it from code with push instead.`,
      status: 503,
      meta: { entryRef, version },
    });
  }
}

/** A step the server can't store from a library build: a code step no library factory made. */
export class LibraryStepUnsupportedError extends CoreError {
  constructor(entryRef: string, key: string) {
    super({
      code: "LIBRARY_STEP_UNSUPPORTED",
      message: `${entryRef}'s code step ${key} wasn't made by a library factory, so it can't be installed.`,
      status: 422,
      meta: { entryRef, key },
    });
  }
}
