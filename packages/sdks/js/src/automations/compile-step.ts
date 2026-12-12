/** Compiles an automation's step and pipeline targets and their args. */
import type { AutomationEvent } from "../contracts/automation-document";
import type { ArgValue } from "../contracts/pipeline-document";
import { argEntries, compileArg } from "../pipelines/compile-args";
import {
  attempt,
  type CompileState,
  type Segment,
} from "../pipelines/compile-state";
import type { RawArgs } from "../pipelines/model";
import { withOwners } from "../pipelines/refs";
import type { SourceSite } from "../pipelines/source";
import type { AutomationTargetData } from "./targets";

function compileArgs(
  state: CompileState,
  args: RawArgs | undefined,
  site: SourceSite | null,
  pointer: readonly Segment[],
  owners: readonly object[],
): Record<string, ArgValue> | undefined {
  if (args === undefined) {
    return undefined;
  }
  const out: Record<string, ArgValue> = {};
  for (const [name, value] of argEntries(args)) {
    const compiled = attempt(state, [...pointer, name], site, () =>
      withOwners(owners, () => compileArg(name, value)),
    );
    if (compiled !== undefined) {
      out[name] = compiled;
    }
  }
  return out;
}

/** A step target's document fields: `kind`, `to` and `args`. */
export function compileStep(
  state: CompileState,
  target: Extract<AutomationTargetData, { kind: "step" }>,
  context: object,
  pointer: readonly Segment[],
): Record<string, unknown> {
  const args = compileArgs(
    state,
    target.target.args,
    target.target.site,
    [...pointer, "args"],
    [context],
  );
  const step =
    target.target.node.kind === "step" ? target.target.node.step : "";
  return { kind: "step", to: step, ...(args === undefined ? {} : { args }) };
}

/** A pipeline target's document fields: `kind`, `to` and `args`. */
export function compilePipeline(
  state: CompileState,
  target: Extract<AutomationTargetData, { kind: "pipeline" }>,
  context: object,
  pointer: readonly Segment[],
): Record<string, unknown> {
  const args = compileArgs(
    state,
    target.args,
    target.site,
    [...pointer, "args"],
    [context],
  );
  return {
    kind: "pipeline",
    to: target.pipeline,
    ...(args === undefined ? {} : { args }),
  };
}

/**
 * A target of a rule about no work item (`schedule`, `slack.mention`): no
 * `.on(...)` and no `attach`; a `slack.mention` rule also starts no steps,
 * since its reply comes from a pipeline run's output.
 */
export function compileNoWorkItemTarget(
  state: CompileState,
  event: AutomationEvent,
  target: AutomationTargetData,
  context: object,
  pointer: readonly Segment[],
  report: (message: string) => void,
): Record<string, unknown> | undefined {
  const rule = `a ${event} rule`;
  const slackMention =
    event === "slack.mention" || event === "integrations.slack.mention";
  switch (target.kind) {
    case "skip":
      return { kind: "skip" };
    case "attach":
      report(
        slackMention
          ? `${rule} can't attach(...) an automation: attaching needs a work item; start a pipeline instead`
          : `${rule} can't attach(...) an automation: attaching needs a work item, so start a step or pipeline that creates one instead`,
      );
      return undefined;
    case "pipeline":
      if (target.on !== undefined) {
        report(
          `${rule}'s pipeline runs for no work item, so it takes no .on(...)`,
        );
        return undefined;
      }
      return compilePipeline(state, target, context, pointer);
    case "step":
      if (slackMention) {
        report(
          `${rule} can't start a step: the reply comes from a pipeline run's output, so start a pipeline instead`,
        );
        return undefined;
      }
      if (target.on !== undefined) {
        report(`${rule}'s step runs for no work item, so it takes no .on(...)`);
        return undefined;
      }
      return compileStep(state, target, context, pointer);
  }
}
