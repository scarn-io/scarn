import type { JsonObject } from "@scarn/shared-core/pipelines";
import type { Lane } from "@/pipeline-executions/pipeline-run/domain/engine/types";
import {
  CLASSIFIED,
  forkDocument,
  forkSteps,
  triageDocument,
  triageSteps,
} from "./engine-fixtures-all";
import { RunSimulator } from "./engine-harness";
import type { Json } from "./engine-fixtures-overrule";

type Nodes = { nodes: Record<string, { next: Json & { routes: Json[] } }> };

/**
 * The triage example with its `classify-issue` routes overridable: through
 * `next.overridable` (every conditional route and `otherwise`), or only the
 * conditional routes listed, and `otherwise` when asked.
 */
export function overridableTriage(
  marked: "next" | { routes: number[]; otherwise: boolean } = "next",
): object {
  const document = triageDocument() as unknown as Nodes;
  const next = document.nodes["classify-issue"]
    ?.next as Nodes["nodes"][string]["next"];
  if (marked === "next") {
    next["overridable"] = true;
    return document;
  }
  for (const index of marked.routes) {
    (next.routes[index] as Json)["overridable"] = true;
  }
  if (marked.otherwise) {
    (next["otherwise"] as Json)["overridable"] = true;
  }
  return document;
}

/** The triage run with `classify-issue` succeeded with `classified`; returns the run and the visit to overrule. */
export function classifiedRun(
  classified: object = CLASSIFIED,
  document: object = overridableTriage(),
): { run: RunSimulator; visitId: string } {
  const run = new RunSimulator(document, triageSteps).start();
  run.succeed("classify-issue", classified as Json as never);
  return { run, visitId: run.visits("classify-issue")[0]?.id as string };
}

/** The fork example with `pick`'s routes overridable, after `pick` chose `left` and `right`. */
export function pickedFork(
  options: { merge: boolean; otherwise: boolean },
  picked: { left: boolean; right: boolean },
): { run: RunSimulator; visitId: string } {
  const document = forkDocument(options) as Nodes;
  (document.nodes["pick"]?.next as Json)["overridable"] = true;
  const run = new RunSimulator(document, forkSteps).start();
  run.succeed("pick", picked);
  return { run, visitId: run.visits("pick")[0]?.id as string };
}

/** The lanes of the run's first group (the `all` split), in index order. */
export function splitLanes(run: RunSimulator): Lane[] {
  const group = run.state.laneGroups[0];
  return run.state.lanes
    .filter((lane) => lane.laneGroupId === group?.id)
    .sort((left, right) => left.index - right.index);
}

export const route = (index: number) => ({ kind: "route", index }) as const;
export const OTHERWISE = { kind: "otherwise", index: 0 } as const;

const TRIAGE_RESULTS: Record<string, JsonObject> = {
  "reproduce-in-browser": { reproduced: true, observedBehavior: "500 on pay" },
  "notify-security": { notified: true },
  "link-duplicates": { linked: 1 },
  "add-to-backlog": { id: "b1" },
  "file-duplicate": { id: "b2" },
  "write-failing-test": { testPath: "tests/pay.test.ts" },
  summarise: { urgent: false, text: "done" },
  "open-pr": { ok: true },
  "update-tracker": { ok: true },
};

/** Completes every open visit of the triage run until the run finishes. */
export function finishTriage(run: RunSimulator): void {
  for (;;) {
    const visit = run.state.visits.find(
      (entry) => entry.status === "active" || entry.status === "waiting",
    );
    if (visit === undefined) {
      return;
    }
    if (visit.nodeId === "security-sign-off") {
      run.decide(visit.nodeId, "approve", "no data leak");
      continue;
    }
    const result =
      visit.nodeId === "capture-screenshot"
        ? { url: `s${visit.input["url"] as string}.png` }
        : TRIAGE_RESULTS[visit.nodeId];
    run.succeedTask(run.latestTaskId(visit.id), result as JsonObject);
  }
}

/** {@link classifiedRun}, finished: the settled run an overrule needs. */
export function finishedTriage(
  classified: object = CLASSIFIED,
  document: object = overridableTriage(),
): { run: RunSimulator; visitId: string } {
  const classifiedOnly = classifiedRun(classified, document);
  finishTriage(classifiedOnly.run);
  return classifiedOnly;
}
