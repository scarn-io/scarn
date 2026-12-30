import { CoreError } from "@scarn/core/lib/errors";
import type { SetupEntity } from "./setup-entity";
import type { SetupDefinitionKind, SetupState } from "../contracts/setup-terms";
import type { SetupKeyClashOwner } from "./setup-install-errors";

type SetupRef = Pick<SetupEntity, "id" | "key" | "kind">;

const setupMeta = (setup: SetupRef) => ({
  id: setup.id,
  key: setup.key,
  kind: setup.kind,
});

/** A setup's own action: rebuilding it or uninstalling it. */
export type SetupAction = "reconfigure" | "upgrade" | "save" | "uninstall";

const actionText: Record<SetupAction, string> = {
  reconfigure: "Reconfiguring",
  upgrade: "Upgrading",
  save: "Saving",
  uninstall: "Uninstalling",
};

/**
 * A definition outside a setup (git's or another setup's) that uses one of
 * the setup's keys: a pipeline pinning one of its steps, or an automation
 * routing to one of its steps or its pipeline, or attaching its automation.
 */
export type SetupDependent = {
  definitionKind: "pipeline" | "automation";
  key: string;
  owner: SetupKeyClashOwner;
  uses: { definitionKind: SetupDefinitionKind; key: string };
};

/** Why a rebuild would break a dependent. */
export type SetupDependentBreak = SetupDependent & {
  reason: "schema_changed" | "archived";
};

const ownerText = (owner: SetupKeyClashOwner) =>
  owner.kind === "git" ? "git" : `setup ${owner.key}`;

const dependentText = (dependent: SetupDependent) =>
  `${dependent.definitionKind} ${dependent.key} (owned by ${ownerText(dependent.owner)}) uses ${dependent.uses.definitionKind} ${dependent.uses.key}`;

/**
 * Reconfigure and Upgrade work on a library setup only; a custom setup
 * changes through its builder session's Save.
 */
export class SetupNotLibraryError extends CoreError {
  constructor(setup: SetupRef, action: SetupAction) {
    super({
      code: "SETUP_NOT_LIBRARY",
      message: `${actionText[action]} needs a library setup; ${setup.key} is a custom setup. Change it in its builder chat instead.`,
      status: 409,
      meta: { setup: setupMeta(setup), action },
    });
  }
}

/**
 * Reconfigure and Upgrade are off once a push has taken over one of the
 * setup's keys, or once it is uninstalled (decision 18).
 */
export class SetupNotActiveError extends CoreError {
  constructor(
    setup: SetupRef & { state: SetupState; archivedAt: Date | null },
    action: SetupAction,
  ) {
    const why =
      setup.archivedAt !== null
        ? "it is uninstalled"
        : `it is ${setup.state}: a push took over some of its definitions`;
    super({
      code: "SETUP_NOT_ACTIVE",
      message: `${actionText[action]} ${setup.key} isn't possible because ${why}.`,
      status: 409,
      meta: {
        setup: setupMeta(setup),
        state: setup.state,
        archived: setup.archivedAt !== null,
        action,
      },
    });
  }
}

/**
 * Reconfigure rebuilds at the setup's version, and the server only builds
 * with its bundled SDK: when that is a different version, upgrade first.
 */
export class SetupUpgradeRequiredError extends CoreError {
  constructor(setup: SetupRef, resolvedVersion: string, serverVersion: string) {
    super({
      code: "SETUP_UPGRADE_REQUIRED",
      message: `${setup.key} is built with @scarn/sdk@${resolvedVersion} and this server builds with ${serverVersion}. Upgrade first, then reconfigure.`,
      status: 409,
      meta: { setup: setupMeta(setup), resolvedVersion, serverVersion },
    });
  }
}

/** The stored options don't pass the entry's options schema at the new version (decision 22). */
export class SetupOptionsStaleError extends CoreError {
  constructor(
    setup: SetupRef,
    version: string,
    issues: readonly { path: string; message: string }[],
  ) {
    super({
      code: "SETUP_OPTIONS_STALE",
      message: `${setup.key}'s options don't fit its entry at @scarn/sdk@${version}: ${issues
        .map((issue) => (issue.path ? `${issue.path}: ${issue.message}` : issue.message))
        .join("; ")}. Reconfigure first.`,
      status: 422,
      meta: { setup: setupMeta(setup), version, issues },
    });
  }
}

/**
 * A rebuild would change the input or result schema of a step a definition
 * outside the setup uses, or archive a definition one routes to (decision
 * 22). Nothing is written.
 */
export class SetupRebuildBreaksDependentsError extends CoreError {
  constructor(
    setup: SetupRef,
    action: SetupAction,
    breaks: readonly SetupDependentBreak[],
  ) {
    super({
      code: "SETUP_REBUILD_BREAKS_DEPENDENTS",
      message: `${actionText[action]} ${setup.key} would break definitions outside it: ${breaks
        .map(
          (each) =>
            `${dependentText(each)}, which would ${
              each.reason === "archived" ? "be archived" : "change its input or result schema"
            }`,
        )
        .join("; ")}.`,
      status: 409,
      meta: { setup: setupMeta(setup), action, dependents: breaks },
    });
  }
}

/** Uninstall archives every definition the setup owns, so nothing outside it may use one (decision 23). */
export class SetupHasDependentsError extends CoreError {
  constructor(setup: SetupRef, dependents: readonly SetupDependent[]) {
    super({
      code: "SETUP_HAS_DEPENDENTS",
      message: `${setup.key} can't be uninstalled while definitions outside it use it: ${dependents
        .map(dependentText)
        .join("; ")}.`,
      status: 409,
      meta: { setup: setupMeta(setup), dependents },
    });
  }
}
