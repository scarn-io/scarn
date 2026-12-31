import {
  parseUuidV7,
  type LaneGroupContract,
  type NodeVisitContract,
  type PipelineExecutionContract,
  type PipelineVersionContract,
} from "@scarn/api/frontend-contracts";
import {
  buildLane,
  buildRunExecution,
  buildRunVersion,
  buildVisit,
} from "./execution-detail-view.test-helpers";

/** Settled runs with lanes, merges and loops, shared by the re-run dialog's tests. */

/** A stable id for a short name, so fixtures read by name. */
export function idOf(name: string) {
  const hex = Buffer.from(name.padEnd(8, "_").slice(-8)).toString("hex");
  return parseUuidV7(
    `019e0000-0000-7000-8${hex.slice(0, 3)}-${hex.slice(-12)}`,
  );
}

type VisitSpec = Partial<
  Omit<NodeVisitContract, "id" | "tasks" | "fromVisitId" | "laneId">
> & { from?: string; lane?: string; group?: string };

export function visitOf(
  name: string,
  nodeId: string,
  { from, lane, group, ...overrides }: VisitSpec = {},
): NodeVisitContract {
  return buildVisit({
    id: idOf(name),
    nodeId,
    fromVisitId: from === undefined ? null : idOf(from),
    laneId: lane === undefined ? null : idOf(lane),
    fromLaneGroupId: group === undefined ? null : idOf(group),
    transition:
      group !== undefined
        ? { kind: "merge", index: 0 }
        : { kind: from === undefined ? "start" : "route", index: 0 },
    ...overrides,
  });
}

export function groupOf(
  name: string,
  spawnedBy: string,
  overrides: Partial<Omit<LaneGroupContract, "id" | "parentLaneId">> & {
    parentLane?: string;
  } = {},
): LaneGroupContract {
  const { parentLane, ...rest } = overrides;
  return {
    parentLaneId: parentLane === undefined ? null : idOf(parentLane),
    spawnedByVisitId: idOf(spawnedBy),
    kind: "each",
    laneCount: 2,
    maxConcurrency: null,
    toleratedFailures: { count: 0 },
    status: "merged",
    ...rest,
    id: idOf(name),
  };
}

export const laneOf = (name: string, group: string, index: number) =>
  buildLane({
    id: idOf(name),
    laneGroupId: idOf(group),
    index,
    route: { kind: "route", index },
    status: "arrived",
  });

export function versionWith(
  start: string,
  nodes: PipelineVersionContract["definition"],
): PipelineVersionContract {
  return {
    ...buildRunVersion(),
    definition: { schemaVersion: 1, key: "rerun", start: { to: start }, nodes },
  };
}

type Json = PipelineVersionContract["definition"];

function step(title: string, ...routes: Json[]): Json {
  const node: Json = {
    kind: "step",
    step: title.toLowerCase().replaceAll(" ", "-"),
    title,
  };
  if (routes.length > 0) node["next"] = { routes };
  return node;
}

const RUN_ID = "019e0000-0000-7000-8000-0000000000ff";

/** `plan` → a lane per file (`edit` → `check`) → `approve` (merge) → `ship`. */
export function itemsRun(): {
  execution: PipelineExecutionContract;
  version: PipelineVersionContract;
} {
  return {
    version: versionWith("plan", {
      plan: step("Plan", { to: "edit", each: { over: "result.files" } }),
      edit: step("Edit file", { to: "check" }),
      check: step("Check edit", { to: "approve", partial: true }),
      approve: {
        kind: "wait",
        for: "decision",
        title: "Approve edits",
        actions: [{ key: "approve", label: "Approve", body: "optional" }],
        next: { routes: [{ to: "ship" }] },
      },
      ship: step("Ship", { to: "done" }),
      done: { kind: "succeed" },
    }),
    execution: buildRunExecution({
      id: RUN_ID,
      attemptNumber: 2,
      visits: [
        visitOf("plan", "plan"),
        visitOf("edit-0", "edit", { from: "plan", lane: "lane-0" }),
        visitOf("edit-1", "edit", { from: "plan", lane: "lane-1" }),
        visitOf("check-0", "check", { from: "edit-0", lane: "lane-0" }),
        visitOf("check-1", "check", { from: "edit-1", lane: "lane-1" }),
        visitOf("approve", "approve", {
          group: "group",
          nodeKind: "wait",
          waitFor: "decision",
        }),
        visitOf("ship", "ship", { from: "approve" }),
        visitOf("done", "done", { from: "ship", nodeKind: "succeed" }),
      ],
      laneGroups: [groupOf("group", "plan")],
      lanes: [laneOf("lane-0", "group", 0), laneOf("lane-1", "group", 1)],
    }),
  };
}

/** `split` runs `fix` and `notify` side by side; only `fix` merges into `report`. */
export function sideLaneRun(): {
  execution: PipelineExecutionContract;
  version: PipelineVersionContract;
} {
  return {
    version: versionWith("split", {
      split: {
        ...step("Split"),
        next: { match: "all", routes: [{ to: "fix" }, { to: "notify" }] },
      },
      fix: step("Fix", { to: "report", partial: true }),
      notify: step("Notify"),
      report: step("Report"),
    }),
    execution: buildRunExecution({
      id: RUN_ID,
      visits: [
        visitOf("split", "split"),
        visitOf("fix", "fix", { from: "split", lane: "lane-0" }),
        visitOf("notify", "notify", { from: "split", lane: "lane-1" }),
        visitOf("report", "report", { group: "group" }),
      ],
      laneGroups: [groupOf("group", "split", { kind: "all" })],
      lanes: [laneOf("lane-0", "group", 0), laneOf("lane-1", "group", 1)],
    }),
  };
}

/** `review` → `fix` → `review` again → `ask` (a question) → `ship`. */
export function loopRun(): {
  execution: PipelineExecutionContract;
  version: PipelineVersionContract;
} {
  return {
    version: versionWith("review", {
      review: step("Review", { to: "fix" }, { to: "ask" }),
      fix: step("Fix", { to: "review" }),
      ask: {
        kind: "wait",
        for: "reply",
        title: "Which release?",
        next: { routes: [{ to: "ship" }] },
      },
      ship: step("Ship"),
    }),
    execution: buildRunExecution({
      id: RUN_ID,
      visits: [
        visitOf("review-1", "review"),
        visitOf("fix", "fix", { from: "review-1" }),
        visitOf("review-2", "review", { from: "fix" }),
        visitOf("ask", "ask", {
          from: "review-2",
          nodeKind: "wait",
          waitFor: "reply",
        }),
        visitOf("ship", "ship", { from: "ask" }),
      ],
    }),
  };
}

/** The run's visit made by `visitOf(name, …)`. */
export function visitNamed(
  execution: PipelineExecutionContract,
  name: string,
): NodeVisitContract {
  const visit = execution.visits.find(
    (candidate) => candidate.id === idOf(name),
  );
  if (!visit) throw new Error(`no visit named ${name}`);
  return visit;
}
