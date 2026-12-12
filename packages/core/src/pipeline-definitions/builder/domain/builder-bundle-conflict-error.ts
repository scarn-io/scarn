import { CoreError } from "@scarn/core/lib/errors";

export type BuilderBundlePartKind = "step" | "pipeline" | "automation";

const CODES = {
  step: "BUILDER_BUNDLE_STEP_EXISTS",
  pipeline: "BUILDER_BUNDLE_PIPELINE_EXISTS",
  automation: "BUILDER_BUNDLE_AUTOMATION_EXISTS",
} as const satisfies Record<BuilderBundlePartKind, string>;

/**
 * A builder bundle item creates a key (`base: null`) the project already has
 * an active version of, with different content (ADR 0029 decision 4). The
 * bundle has to rename it, or edit the existing one.
 */
export class BuilderBundleConflictError extends CoreError {
  constructor(kind: BuilderBundlePartKind, key: string) {
    super({
      code: CODES[kind],
      message: `A ${kind} called ${key} already exists. Rename this one, or edit the existing one?`,
      status: 409,
      meta: { kind, key },
    });
  }
}

/**
 * A builder bundle item's `base` is no longer the key's active version: it
 * edits a version that has since been replaced, or creates a key that has
 * since been saved (ADR 0029 decision 4). Checked when drafting and again
 * when the session is saved.
 */
export class BuilderBundleStaleBaseError extends CoreError {
  constructor(
    kind: BuilderBundlePartKind,
    key: string,
    base: number | null,
    active: number | null,
  ) {
    super({
      code: "BUILDER_BUNDLE_BASE_STALE",
      message: `Someone changed ${key} since you started.`,
      status: 409,
      meta: { kind, key, base, active },
    });
  }
}

/**
 * Saving a builder bundle enables its automation, so it must be a project
 * automation; a work-item automation runs where it's attached.
 */
export class BuilderBundleWorkItemAutomationError extends CoreError {
  constructor(key: string) {
    super({
      code: "BUILDER_BUNDLE_AUTOMATION_NOT_PROJECT_SCOPE",
      message: `The automation ${key} runs on the work items it's attached to, so the builder can't enable it. Attach it to a work item instead.`,
      status: 422,
      meta: { kind: "automation", key },
    });
  }
}
