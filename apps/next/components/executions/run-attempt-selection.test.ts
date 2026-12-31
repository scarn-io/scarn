import { describe, expect, test } from "bun:test";
import {
  parseUuidV7,
  type LaneGroupContract,
} from "@scarn/api/frontend-contracts";
import { parseAttemptLink } from "./execution-detail-params";
import {
  buildLane,
  buildRunAttempt,
  buildRunExecution,
  buildVisit,
} from "./execution-detail-view.test-helpers";
import { attemptForLink, selectionInAttempt } from "./run-attempt-selection";
import { attemptView } from "./run-attempt-view";

const id = (suffix: string) =>
  parseUuidV7(`019e9a92-b432-73e8-9341-${suffix.padStart(12, "0")}`);
const at = (second: number) =>
  `2026-06-05T12:00:${String(second).padStart(2, "0")}.000Z`;
const LANE_A = id("a1");
const LANE_B = id("a2");

const replaced = {
  status: "superseded",
  supersededInAttempt: 2,
  statusBeforeSuperseded: "succeeded",
} as const;

const triage = buildVisit({ id: id("1"), nodeId: "triage", createdAt: at(1) });
const reviewA1 = buildVisit({
  id: id("2"),
  nodeId: "review",
  laneId: LANE_A,
  createdAt: at(2),
  ...replaced,
});
const reviewB1 = buildVisit({
  id: id("3"),
  nodeId: "review",
  laneId: LANE_B,
  createdAt: at(3),
  ...replaced,
});
const fix1 = buildVisit({
  id: id("4"),
  nodeId: "fix",
  createdAt: at(4),
  ...replaced,
});
const reviewA2 = buildVisit({
  id: id("5"),
  nodeId: "review",
  laneId: LANE_A,
  attemptNumber: 2,
  createdAt: at(5),
});
const reviewB2 = buildVisit({
  id: id("6"),
  nodeId: "review",
  laneId: LANE_B,
  attemptNumber: 2,
  createdAt: at(6),
});
const done2 = buildVisit({
  id: id("7"),
  nodeId: "done",
  nodeKind: "succeed",
  attemptNumber: 2,
  createdAt: at(7),
});

const execution = buildRunExecution({
  id: id("e1"),
  attemptNumber: 2,
  attempts: [buildRunAttempt({ number: 1 }), buildRunAttempt({ number: 2 })],
  visits: [triage, reviewA1, reviewB1, fix1, reviewA2, reviewB2, done2],
});

describe("selectionInAttempt", () => {
  const first = attemptView(execution, 1).execution;
  const latest = attemptView(execution, 2).execution;

  test("keeps a visit the attempt also shows", () => {
    expect(
      selectionInAttempt(first, { nodeId: "triage", visit: triage }, latest),
    ).toEqual({ kind: "step", nodeId: "triage", visitId: null });
  });

  test("else opens the node's visit in the same lane", () => {
    expect(
      selectionInAttempt(first, { nodeId: "review", visit: reviewA2 }, latest),
    ).toEqual({ kind: "step", nodeId: "review", visitId: reviewA1.id });
    expect(
      selectionInAttempt(latest, { nodeId: "review", visit: reviewA1 }, first),
    ).toEqual({ kind: "step", nodeId: "review", visitId: reviewA2.id });
  });

  test("else the node's latest visit", () => {
    expect(
      selectionInAttempt(
        first,
        { nodeId: "review", visit: { id: id("99"), laneId: id("a9") } },
        latest,
      ),
    ).toEqual({ kind: "step", nodeId: "review", visitId: null });
    expect(
      selectionInAttempt(first, { nodeId: "fix", visit: null }, latest),
    ).toEqual({
      kind: "step",
      nodeId: "fix",
      visitId: null,
    });
  });

  test("else the landing visit", () => {
    expect(
      selectionInAttempt(latest, { nodeId: "fix", visit: fix1 }, first),
    ).toEqual({
      kind: "step",
      nodeId: "done",
      visitId: null,
    });
    expect(selectionInAttempt(latest, null, first)).toEqual({
      kind: "step",
      nodeId: "done",
      visitId: null,
    });
  });

  test("is the overview when the attempt has no visits", () => {
    expect(
      selectionInAttempt(
        { visits: [], lanes: [], laneGroups: [] },
        { nodeId: "fix", visit: fix1 },
        first,
      ),
    ).toEqual({ kind: "overview" });
  });
});

describe("selectionInAttempt when the split ran again", () => {
  type Spec = {
    prefix: string;
    attempt: number;
    routes?: readonly number[];
  };
  const group = (
    groupId: string,
    spawnedByVisitId: string,
    kind: "each" | "all",
    parentLaneId: string | null = null,
  ): LaneGroupContract => ({
    id: id(groupId),
    parentLaneId: parentLaneId === null ? null : id(parentLaneId),
    spawnedByVisitId: id(spawnedByVisitId),
    kind,
    laneCount: 2,
    maxConcurrency: null,
    toleratedFailures: { count: 0 },
    status: "merged",
  });
  const view = ({ prefix: p, attempt, routes = [0, 1] }: Spec) => ({
    laneGroups: [
      group(`${p}10`, `${p}01`, "each"),
      group(`${p}20`, `${p}02`, "all", `${p}11`),
      group(`${p}30`, `${p}03`, "all", `${p}12`),
    ],
    lanes: [
      buildLane({ id: id(`${p}11`), laneGroupId: id(`${p}10`), index: 0 }),
      buildLane({ id: id(`${p}12`), laneGroupId: id(`${p}10`), index: 1 }),
      buildLane({
        id: id(`${p}13`),
        laneGroupId: id(`${p}10`),
        index: 2,
        route: { kind: "merge", index: 0 },
        origin: "merge",
      }),
      ...["2", "3"].flatMap((nested) =>
        routes.map((route, index) =>
          buildLane({
            id: id(`${p}${nested}${String(route + 1)}`),
            laneGroupId: id(`${p}${nested}0`),
            index,
            route: { kind: "route", index: route },
          }),
        ),
      ),
    ],
    visits: [
      buildVisit({ id: id(`${p}01`), nodeId: "split", createdAt: at(1) }),
      ...["1", "2"].map((lane) =>
        buildVisit({
          id: id(`${p}0${String(Number(lane) + 1)}`),
          nodeId: "fan",
          laneId: id(`${p}1${lane}`),
          attemptNumber: attempt,
          createdAt: at(2),
        }),
      ),
      ...["13", "21", "22", "31", "32"].map((lane, index) =>
        buildVisit({
          id: id(`${p}5${lane}`),
          nodeId: "check",
          laneId: id(`${p}${lane}`),
          attemptNumber: attempt,
          createdAt: at(10 + index),
        }),
      ),
    ],
  });
  const before = view({ prefix: "c", attempt: 1 });
  const after = view({ prefix: "d", attempt: 2 });
  const keptLane = (lane: string, target = after) => {
    const selected = before.visits.find(
      (visit) => visit.id === id(`c5${lane}`),
    );
    return selectionInAttempt(
      target,
      { nodeId: "check", visit: selected ?? null },
      before,
    );
  };

  test("keeps the lane at the same place, up through its parents", () => {
    for (const lane of ["21", "22", "31"]) {
      expect(keptLane(lane)).toEqual({
        kind: "step",
        nodeId: "check",
        visitId: id(`d5${lane}`),
      });
    }
  });

  test("a continuation lane matches only a continuation lane", () => {
    expect(keptLane("13")).toEqual({
      kind: "step",
      nodeId: "check",
      visitId: id("d513"),
    });
  });

  test("a route's lane is found by its route, whatever its index", () => {
    const only = view({ prefix: "d", attempt: 2, routes: [1] });
    expect(keptLane("22", only)).toMatchObject({ visitId: id("d522") });
  });

  test("a lane with no counterpart gives way to the node's latest visit", () => {
    const noLanes = { ...after, lanes: [], laneGroups: [] };
    expect(keptLane("21", noLanes)).toEqual({
      kind: "step",
      nodeId: "check",
      visitId: null,
    });
  });
});

describe("attemptForLink", () => {
  const open = (query: string, run = execution) =>
    attemptForLink(run, parseAttemptLink(new URLSearchParams(query)));

  test("opens the attempt it names", () => {
    expect(open("attempt=1")).toBe(1);
    expect(open("attempt=2")).toBe(2);
  });

  test("an absent or unknown attempt is the latest", () => {
    expect(open("")).toBe(2);
    expect(open("step=review")).toBe(2);
    expect(open("attempt=9")).toBe(2);
    expect(open("attempt=first")).toBe(2);
  });

  test("a superseded visit opens the last attempt that shows it", () => {
    expect(open(`step=review&visit=${reviewA1.id}`)).toBe(1);
    expect(open(`visit=${reviewA1.id}`)).toBe(1);
    expect(open(`step=review&details=${reviewA1.id}`)).toBe(1);
    expect(open(`details=${reviewA1.id}`)).toBe(1);
  });

  test("a visit still shown, unknown or of another step opens the latest", () => {
    expect(open(`step=triage&visit=${triage.id}`)).toBe(2);
    expect(open(`step=review&visit=${id("99")}`)).toBe(2);
    expect(open(`step=triage&visit=${reviewA1.id}`)).toBe(2);
  });

  test("the attempt a link names wins over its visit", () => {
    expect(open(`attempt=2&step=review&visit=${reviewA1.id}`)).toBe(2);
    expect(open(`attempt=9&step=review&visit=${reviewA1.id}`)).toBe(2);
  });

  test("a visit superseded before runs had attempts opens attempt 1", () => {
    const legacy = buildVisit({
      id: id("8"),
      nodeId: "review",
      status: "superseded",
    });
    const run = { ...execution, visits: [...execution.visits, legacy] };
    expect(open(`step=review&visit=${legacy.id}`, run)).toBe(1);
  });

  test("a run that lists no attempts opens its only one", () => {
    const run = buildRunExecution({ id: id("e2"), visits: [triage] });
    expect(open("", run)).toBe(1);
    expect(open("attempt=1", run)).toBe(1);
    expect(open("attempt=2", run)).toBe(1);
  });
});
