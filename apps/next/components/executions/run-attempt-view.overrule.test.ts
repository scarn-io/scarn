import { describe, expect, test } from "bun:test";
import {
  parseUuidV7,
  type AnyJsonObject,
  type PipelineExecutionContract,
} from "@scarn/api/frontend-contracts";
import {
  buildLane,
  buildRunAttempt,
  buildRunExecution,
  buildVisit,
} from "./execution-detail-view.test-helpers";
import { overruleEdgeMarks, readVisitRouting } from "./overrule-routes";
import { attemptView } from "./run-attempt-view";

const id = (suffix: string) =>
  parseUuidV7(`019e9a92-b432-73e8-9341-${suffix.padStart(12, "0")}`);
const at = (minute: number) =>
  `2026-06-05T12:${String(minute).padStart(2, "0")}:00.000Z`;
const RUN_ID = id("e1");

describe("attemptView on an overrule", () => {
  const route = (index: number) => ({ kind: "route", index });
  const overrule = (from: number, to: number, when: string) => ({
    from: [route(from)],
    to: [route(to)],
    byUserId: id("f1"),
    at: when,
    reason: `to ${String(to)}`,
    missingArgs: [],
  });
  const execution = buildRunExecution({
    id: RUN_ID,
    attemptNumber: 3,
    attempts: [
      buildRunAttempt({ number: 1, startedAt: at(0) }),
      buildRunAttempt({ number: 2, startedAt: at(10), kind: "overrule" }),
      buildRunAttempt({ number: 3, startedAt: at(20), kind: "overrule" }),
    ],
    visits: [
      buildVisit({
        id: id("1"),
        nodeId: "review",
        routing: {
          checked: [],
          taken: [route(2)],
          overrules: [
            overrule(0, 1, "2026-06-05T14:10:00.000+02:00"),
            overrule(1, 2, at(20)),
          ],
        },
      }),
    ],
  });
  const routingIn = (run: PipelineExecutionContract, number: number) =>
    attemptView(run, number).execution.visits[0]?.routing ?? null;

  test("each attempt took the routes it had then", () => {
    expect(
      [1, 2, 3].map(
        (number) => readVisitRouting(routingIn(execution, number))?.taken,
      ),
    ).toEqual([
      [{ kind: "route", index: 0 }],
      [{ kind: "route", index: 1 }],
      [{ kind: "route", index: 2 }],
    ]);
  });

  test("an attempt lists no overrule made after it", () => {
    expect(
      [1, 2, 3].map((number) =>
        readVisitRouting(routingIn(execution, number))?.overrules.map(
          (entry) => entry.reason,
        ),
      ),
    ).toEqual([[], ["to 1"], ["to 1", "to 2"]]);
    expect(
      overruleEdgeMarks(attemptView(execution, 1).execution.visits).size,
    ).toBe(0);
  });

  test("keeps routing it can't read as it is", () => {
    const routings: AnyJsonObject[] = [
      { taken: [route(0)] },
      { taken: [route(0)], overrules: "none" },
      { taken: [route(0)], overrules: [null, "x", { at: at(10) }] },
      { taken: [route(0)], overrules: [{ from: [route(1)], at: "soon" }] },
    ];
    for (const routing of routings) {
      const run = {
        ...execution,
        visits: [buildVisit({ id: id("1"), nodeId: "review", routing })],
      };
      expect(routingIn(run, 1)).toEqual(routing);
    }
  });
});

describe("attemptView on an overrule of a split's routes", () => {
  const route = (index: number) => ({ kind: "route", index });
  const GROUP = id("a1");
  const lane = (
    suffix: string,
    index: number,
    routeIndex: number,
    status: "ended" | "cancelled",
  ) =>
    buildLane({
      id: id(suffix),
      laneGroupId: GROUP,
      index,
      route: route(routeIndex),
      status,
    });
  const state = (status: "ended" | "cancelled") => ({
    status,
    arrivedAtNodeId: null,
    arrivalArgs: null,
    arrivedFromVisitId: null,
    arrivalTransition: null,
    mergedIntoVisitId: null,
  });
  const removed = buildRunExecution({
    id: RUN_ID,
    attemptNumber: 2,
    attempts: [
      buildRunAttempt({
        number: 1,
        startedAt: at(0),
        laneGroups: { [GROUP]: { status: "merged", laneCount: 2 } },
        lanes: { [id("b1")]: state("ended"), [id("b2")]: state("ended") },
      }),
      buildRunAttempt({ number: 2, startedAt: at(10), kind: "overrule" }),
    ],
    laneGroups: [
      {
        id: GROUP,
        parentLaneId: null,
        spawnedByVisitId: id("1"),
        kind: "all",
        laneCount: 1,
        maxConcurrency: null,
        toleratedFailures: { count: 0 },
        status: "merged",
      },
    ],
    lanes: [lane("b1", 0, 0, "ended"), lane("b2", 1, 1, "cancelled")],
    visits: [
      buildVisit({
        id: id("1"),
        nodeId: "split",
        routing: {
          checked: [],
          taken: [route(0)],
          overrules: [
            {
              from: [route(0), route(1)],
              to: [route(0)],
              byUserId: id("f1"),
              at: at(10),
              reason: "one is enough",
              missingArgs: [],
            },
          ],
        },
      }),
    ],
  });
  const lanesIn = (run: PipelineExecutionContract, number: number) => {
    const { lanes, laneGroups } = attemptView(run, number).execution;
    expect(laneGroups[0]?.laneCount).toBe(
      lanes.filter(({ origin }) => origin === "split").length,
    );
    return lanes.map((entry) => entry.id);
  };

  test("a removed route's lane shows only in the attempt that took it", () => {
    expect(lanesIn(removed, 1)).toEqual([id("b1"), id("b2")]);
    expect(lanesIn(removed, 2)).toEqual([id("b1")]);
  });

  test("a route removed and added again shows its new lane alone", () => {
    const [split] = removed.visits;
    const [group] = removed.laneGroups;
    if (!split || !group) throw new Error("Expected a split");
    const again = {
      ...removed,
      laneGroups: [{ ...group, laneCount: 2 }],
      lanes: [...removed.lanes, lane("b3", 2, 1, "cancelled")],
      visits: [
        {
          ...split,
          routing: { ...split.routing, taken: [route(0), route(1)] },
        },
      ],
    };
    expect(lanesIn(again, 2)).toEqual([id("b1"), id("b3")]);
  });

  test("a cancelled run keeps the cancelled lanes of its routes, and continuation lanes", () => {
    const merged = {
      ...lane("b4", 2, 0, "cancelled"),
      origin: "merge" as const,
      route: { kind: "merge", index: 0 },
    };
    const cancelled = {
      ...removed,
      lanes: [lane("b1", 0, 0, "cancelled"), merged],
    };
    expect(lanesIn(cancelled, 2)).toEqual([id("b1"), id("b4")]);
  });
});
