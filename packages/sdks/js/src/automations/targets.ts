/**
 * Automation targets at run time: `skip`, `attach(...)` and `.on(...)` on a
 * step call or pipeline. Each is an opaque frozen value whose data lives in
 * a WeakMap, like pipeline targets. This module imports nothing that builds
 * handles, so step handles and `definePipeline` can attach `.on` without an
 * import cycle.
 */
import { TAG } from "../brands";
import { brand } from "../typed-values";
import type { AutomationTarget } from "./types";
import type { AutomationScope, AutomationSubject } from "./events";
import { AuthoringError } from "../pipelines/errors";
import type { RawArgs, TargetData } from "../pipelines/model";
import { captureSite, type SourceSite } from "../pipelines/source";

const SUBJECT = Symbol("scarn.automation.subject");

/** `on` is undefined when the author didn't call `.on(...)`. */
export type AutomationTargetData =
  | {
      kind: "step";
      target: TargetData;
      on: AutomationSubject | undefined;
      site: SourceSite | null;
    }
  | {
      kind: "pipeline";
      pipeline: string;
      args: RawArgs | undefined;
      on: AutomationSubject | undefined;
      site: SourceSite | null;
    }
  | { kind: "attach"; automation: string; site: SourceSite | null }
  | { kind: "skip"; site: SourceSite | null };

const targets = new WeakMap<object, AutomationTargetData>();

export function registerAutomationTarget(
  data: AutomationTargetData,
): AutomationTarget<AutomationScope> {
  const value = Object.freeze({ [TAG]: "automation_target", kind: data.kind });
  targets.set(value, data);
  return brand<AutomationTarget<AutomationScope>>(value);
}

export function automationTargetOf(
  // eslint-disable-next-line local/no-unknown-parameter-type -- inspects author values
  value: unknown,
): AutomationTargetData | undefined {
  return (typeof value === "object" || typeof value === "function") &&
    value !== null
    ? targets.get(value)
    : undefined;
}

/** Marks `value` as `r.workItem` or `r.child`, for `.on(...)`. */
export function markSubject<T extends object>(
  value: T,
  subject: AutomationSubject,
): T {
  Object.defineProperty(value, SUBJECT, { value: subject, enumerable: false });
  return value;
}

// eslint-disable-next-line local/no-unknown-parameter-type -- inspects author values
function subjectOf(value: unknown): AutomationSubject {
  const subject =
    typeof value === "object" && value !== null && SUBJECT in value
      ? (value as { [SUBJECT]: AutomationSubject })[SUBJECT]
      : undefined;
  if (subject === undefined) {
    throw new AuthoringError(
      "AUTOMATION_WORK_ITEM_INVALID",
      ".on(...) takes the work item to start for: r.workItem, or r.child on child.* events",
    );
  }
  return subject;
}

/** `.on(subject)` on a step call: the step's Task, for that work item. */
export function stepOn(target: TargetData): (subject: object) => object {
  return (subject: object) =>
    registerAutomationTarget({
      kind: "step",
      target,
      on: subjectOf(subject),
      site: captureSite(),
    });
}

/** `.on(subject)` on a pipeline or a pipeline call: a run of it, for that work item. */
export function pipelineOn(
  pipeline: string,
  args: RawArgs | undefined,
): (subject: object) => AutomationTarget<AutomationScope> {
  return (subject: object) =>
    registerAutomationTarget({
      kind: "pipeline",
      pipeline,
      args,
      on: subjectOf(subject),
      site: captureSite(),
    });
}

/**
 * Calling a pipeline: a run of it started with `args` as its input. The
 * target has `.on(subject)` to start it for a work item.
 */
export function pipelineCall(pipeline: string): (args?: RawArgs) => object {
  return (args?: RawArgs) => {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- JS callers
    if (args !== undefined && (typeof args !== "object" || args === null)) {
      throw new AuthoringError(
        "AUTOMATION_ARGS_NOT_OBJECT",
        `args for pipeline "${pipeline}" must be an object`,
      );
    }
    const target = { [TAG]: "automation_target", kind: "pipeline" };
    Object.defineProperty(target, "on", {
      value: pipelineOn(pipeline, args),
      enumerable: false,
    });
    targets.set(Object.freeze(target), {
      kind: "pipeline",
      pipeline,
      args,
      on: undefined,
      site: captureSite(),
    });
    return target;
  };
}
