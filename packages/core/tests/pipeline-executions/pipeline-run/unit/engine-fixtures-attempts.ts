/** Settled runs that the attempt tests act on, and what they read from them. */
import type {
  Command,
  Visit,
} from "@/pipeline-executions/pipeline-run/domain/engine/types";
import { RunSimulator } from "./engine-harness";
import type { Doc } from "./engine-fixtures";
import { CLASSIFIED } from "./engine-fixtures-all";
import { finishItems, itemsPipeline, itemSteps } from "./engine-fixtures-items";
import {
  reproductionPipeline,
  reproductionSteps,
} from "./engine-fixtures-overrule";
import {
  classifiedRun,
  overridableTriage,
} from "./engine-fixtures-overrule-all";

export const evaluation = {
  quality: 0.9,
  hasRumSession: false,
  maxAttempts: 3,
  summary: "crash",
  missingDetails: [],
};

export const confident = {
  reproductionConfidence: 0.9,
  evidenceVerdict: "reproduced",
};

export const cancel = (run: RunSimulator) =>
  run.send({ type: "cancel", userId: "canceller" });

export const firstVisit = (run: RunSimulator, nodeId: string): Visit =>
  run.visits(nodeId)[0] as Visit;

export const startsOf = (run: RunSimulator) =>
  run.last.commands.filter(
    (command): command is Extract<Command, { type: "startAttempt" }> =>
      command.type === "startAttempt",
  );

/** The bug pipeline failed at `failing-test`, with an overridable route behind it. */
export function failedReproduction() {
  const run = new RunSimulator(reproductionPipeline(), reproductionSteps);
  run.start();
  run.succeed("evaluate", evaluation);
  run.succeed("reproduce-from-logs", confident);
  run.succeed("report-reproduction", { summary: "s", notes: "n" });
  run.fail("failing-test");
  return { run, visitId: firstVisit(run, "report-reproduction").id };
}

export function itemsRun() {
  const run = new RunSimulator(itemsPipeline(), itemSteps).start();
  run.succeed("plan-changes", { files: ["a", "b"], summary: "s", count: 2 });
  return run;
}

export function finishLane(run: RunSimulator, item: number) {
  run.succeed("edit-file", { path: `p${String(item)}`, diff: "+" }, { item });
  run.succeed("review-edit", { approved: true, confidence: 0.9 }, { item });
}

export function finishedItems() {
  const run = itemsRun();
  finishLane(run, 0);
  finishLane(run, 1);
  finishItems(run);
  return run;
}

/** The triage run at `summarise`, its top-level merge, with `link-duplicates` still running on its lane. */
export function atSummarise(document: Doc = overridableTriage() as Doc) {
  const { run, visitId } = classifiedRun(
    { ...CLASSIFIED, category: "bug" },
    document,
  );
  run.succeed("reproduce-in-browser", {
    reproduced: true,
    observedBehavior: "500",
  });
  run.succeed("capture-screenshot", { url: "s/cart.png" }, { item: 0 });
  run.succeed("capture-screenshot", { url: "s/pay.png" }, { item: 1 });
  run.succeed("write-failing-test", { testPath: "a.test.ts" });
  return { run, visitId };
}
