import { describe, expect, test } from "bun:test";
import {
  parseUuidV7,
  type LaneGroupContract,
  type PipelineExecutionContract,
} from "@scarn/api/frontend-contracts";
import {
  buildLane,
  buildRunAttempt,
  buildRunExecution,
  buildVisit,
} from "./execution-detail-view.test-helpers";
import { attemptView, lastAttemptShowing } from "./run-attempt-view";

const id = (suffix: string) =>
  parseUuidV7(`019e9a92-b432-73e8-9341-${suffix.padStart(12, "0")}`);
const at = (minute: number) =>
  `2026-06-05T12:${String(minute).padStart(2, "0")}:00.000Z`;
const RUN_ID = id("e1");

const shownIds = (execution: PipelineExecutionContract, number: number) =>
  attemptView(execution, number).execution.visits.map((visit) => visit.id);

const statusOf = (
  execution: PipelineExecutionContract,
  number: number,
  visitId: string,
) =>
  attemptView(execution, number).execution.visits.find(
    (visit) => visit.id === visitId,
  )?.status;

const failure = { name: "StepFailed", message: "boom" };

describe("attemptView on a full re-run", () => {
  const execution = buildRunExecution({
    id: RUN_ID,
    attemptNumber: 2,
    runStatus: "active",
    status: "running",
    startedAt: at(0),
    updatedAt: at(12),
    attempts: [
      buildRunAttempt({
        number: 1,
        startedAt: at(0),
        completedAt: at(5),
        status: "failed",
        endNodeId: "broken",
        error: failure,
      }),
      buildRunAttempt({ number: 2, startedAt: at(10), status: "active" }),
    ],
    visits: [
      buildVisit({
        id: id("1"),
        nodeId: "review",
        status: "superseded",
        supersededInAttempt: 2,
        statusBeforeSuperseded: "succeeded",
      }),
      buildVisit({
        id: id("2"),
        nodeId: "fix",
        status: "superseded",
        supersededInAttempt: 2,
        statusBeforeSuperseded: "failed",
      }),
      buildVisit({
        id: id("3"),
        nodeId: "review",
        status: "active",
        attemptNumber: 2,
      }),
    ],
  });

  test("each attempt shows only its own visits, none carried", () => {
    expect(shownIds(execution, 1)).toEqual([id("1"), id("2")]);
    expect(shownIds(execution, 2)).toEqual([id("3")]);
    expect(attemptView(execution, 1).carried.size).toBe(0);
    expect(attemptView(execution, 2).carried.size).toBe(0);
  });

  test("a visit superseded later has the status it had before", () => {
    expect(statusOf(execution, 1, id("1"))).toBe("succeeded");
    expect(statusOf(execution, 1, id("2"))).toBe("failed");
  });

  test("an earlier attempt shows the run as it ended then", () => {
    const view = attemptView(execution, 1);
    expect(view).toMatchObject({ number: 1, latest: false });
    expect(view.execution).toMatchObject({
      attemptNumber: 1,
      runStatus: "failed",
      status: "failed",
      waitingFor: null,
      endNodeId: "broken",
      error: failure,
      output: null,
      startedAt: at(0),
      completedAt: at(5),
      updatedAt: at(5),
    });
  });

  test("the latest attempt keeps the run's live outcome, timed from its own start", () => {
    const view = attemptView(execution, 2);
    expect(view).toMatchObject({ number: 2, latest: true });
    expect(view.execution).toMatchObject({
      attemptNumber: 2,
      runStatus: "active",
      status: "running",
      startedAt: at(10),
      completedAt: null,
      updatedAt: at(12),
    });
  });

  test("an unknown number is the latest attempt", () => {
    expect(attemptView(execution, 7)).toEqual(attemptView(execution, 2));
    expect(attemptView(execution, 0)).toEqual(attemptView(execution, 2));
  });

  test("leaves the execution it was given alone", () => {
    const before = structuredClone(execution);
    attemptView(execution, 1);
    expect(execution).toEqual(before);
  });
});

describe("attemptView on a cancelled attempt", () => {
  test("shows who cancelled it, and the output only where there is one", () => {
    const userId = id("f1");
    const execution = buildRunExecution({
      id: RUN_ID,
      attemptNumber: 2,
      output: { verdict: "ok" },
      attempts: [
        buildRunAttempt({
          number: 1,
          status: "cancelled",
          cancelledByUserId: userId,
        }),
        buildRunAttempt({ number: 2, output: { verdict: "ok" } }),
      ],
    });
    expect(attemptView(execution, 1).execution).toMatchObject({
      status: "cancelled",
      cancelledByUserId: userId,
      output: null,
    });
    expect(attemptView(execution, 2).execution).toMatchObject({
      status: "succeeded",
      cancelledByUserId: null,
      output: { verdict: "ok" },
    });
  });
});

describe("attemptView across three attempts", () => {
  const execution = buildRunExecution({
    id: RUN_ID,
    attemptNumber: 3,
    attempts: [1, 2, 3].map((number) => buildRunAttempt({ number })),
    visits: [
      buildVisit({ id: id("1"), nodeId: "triage" }),
      buildVisit({
        id: id("2"),
        nodeId: "review",
        status: "superseded",
        supersededInAttempt: 2,
        statusBeforeSuperseded: "failed",
      }),
      buildVisit({ id: id("3"), nodeId: "review", attemptNumber: 2 }),
      buildVisit({
        id: id("4"),
        nodeId: "report",
        attemptNumber: 2,
        status: "superseded",
        supersededInAttempt: 3,
        statusBeforeSuperseded: "succeeded",
      }),
      buildVisit({ id: id("5"), nodeId: "report", attemptNumber: 3 }),
    ],
  });

  test("a partial re-run carries the visits it kept", () => {
    expect(shownIds(execution, 1)).toEqual([id("1"), id("2")]);
    expect(shownIds(execution, 2)).toEqual([id("1"), id("3"), id("4")]);
    expect(shownIds(execution, 3)).toEqual([id("1"), id("3"), id("5")]);
  });

  test("a carried visit names the attempt that created it", () => {
    expect([...attemptView(execution, 1).carried]).toEqual([]);
    expect([...attemptView(execution, 2).carried]).toEqual([[id("1"), 1]]);
    expect([...attemptView(execution, 3).carried]).toEqual([
      [id("1"), 1],
      [id("3"), 2],
    ]);
  });

  test("no attempt shows a superseded visit", () => {
    for (const number of [1, 2, 3]) {
      expect(
        attemptView(execution, number).execution.visits.some(
          (visit) => visit.status === "superseded",
        ),
      ).toBe(false);
    }
  });

  test("lastAttemptShowing is the attempt before the one that superseded it", () => {
    expect(
      execution.visits.map((visit) => lastAttemptShowing(execution, visit)),
    ).toEqual([3, 1, 3, 2, 3]);
  });
});

describe("attemptView on lanes", () => {
  const laneGroup = (
    overrides: Partial<LaneGroupContract> &
      Pick<LaneGroupContract, "id" | "spawnedByVisitId">,
  ): LaneGroupContract => ({
    parentLaneId: null,
    kind: "each",
    laneCount: 1,
    maxConcurrency: null,
    toleratedFailures: { count: 0 },
    status: "merged",
    ...overrides,
  });
  const noArrival = {
    arrivedAtNodeId: null,
    arrivalArgs: null,
    arrivedFromVisitId: null,
    arrivalTransition: null,
    mergedIntoVisitId: null,
  };
  const arrival = {
    arrivedAtNodeId: "merge",
    arrivalArgs: { score: 1 },
    arrivedFromVisitId: id("2"),
    arrivalTransition: { kind: "route", index: 0 },
    mergedIntoVisitId: id("3"),
  };
  const split = buildVisit({ id: id("1"), nodeId: "split" });
  const superseded = {
    status: "superseded",
    supersededInAttempt: 2,
    statusBeforeSuperseded: "succeeded",
  } as const;

  test("lanes and groups have the state they ended the attempt in", () => {
    const execution = buildRunExecution({
      id: RUN_ID,
      attemptNumber: 2,
      attempts: [
        buildRunAttempt({
          number: 1,
          laneGroups: { [id("a1")]: { status: "merged", laneCount: 1 } },
          lanes: { [id("b1")]: { status: "arrived", ...arrival } },
        }),
        buildRunAttempt({ number: 2 }),
      ],
      visits: [split],
      laneGroups: [
        laneGroup({
          id: id("a1"),
          spawnedByVisitId: split.id,
          status: "open",
          laneCount: 2,
        }),
      ],
      lanes: [
        buildLane({ id: id("b1"), laneGroupId: id("a1") }),
        buildLane({ id: id("b2"), laneGroupId: id("a1"), index: 1 }),
      ],
    });

    const first = attemptView(execution, 1).execution;
    expect(first.laneGroups).toEqual([
      laneGroup({ id: id("a1"), spawnedByVisitId: split.id }),
    ]);
    expect(first.lanes).toEqual([
      buildLane({
        id: id("b1"),
        laneGroupId: id("a1"),
        status: "arrived",
        ...arrival,
      }),
    ]);

    const latest = attemptView(execution, 2).execution;
    expect(latest.laneGroups).toEqual(execution.laneGroups);
    expect(latest.lanes).toEqual(execution.lanes);
  });

  test("lanes a replaced split spawned stay in the attempts that show it", () => {
    const again = buildVisit({
      id: id("4"),
      nodeId: "split",
      attemptNumber: 2,
    });
    const execution = buildRunExecution({
      id: RUN_ID,
      attemptNumber: 2,
      attempts: [
        buildRunAttempt({
          number: 1,
          laneGroups: { [id("a1")]: { status: "merged", laneCount: 1 } },
          lanes: { [id("b1")]: { status: "ended", ...noArrival } },
        }),
        buildRunAttempt({
          number: 2,
          laneGroups: {
            [id("a1")]: { status: "merged", laneCount: 1 },
            [id("a2")]: { status: "merged", laneCount: 1 },
          },
          lanes: {
            [id("b1")]: { status: "cancelled", ...noArrival },
            [id("b2")]: { status: "ended", ...noArrival },
          },
        }),
      ],
      visits: [{ ...split, ...superseded }, again],
      laneGroups: [
        laneGroup({ id: id("a1"), spawnedByVisitId: split.id }),
        laneGroup({ id: id("a2"), spawnedByVisitId: again.id }),
      ],
      lanes: [
        buildLane({
          id: id("b1"),
          laneGroupId: id("a1"),
          status: "cancelled",
        }),
        buildLane({ id: id("b2"), laneGroupId: id("a2"), status: "ended" }),
      ],
    });

    const lanesIn = (number: number) => {
      const { laneGroups, lanes } = attemptView(execution, number).execution;
      return {
        groups: laneGroups.map((group) => group.id),
        lanes: lanes.map((lane) => [lane.id, lane.status]),
      };
    };
    expect(lanesIn(1)).toEqual({
      groups: [id("a1")],
      lanes: [[id("b1"), "ended"]],
    });
    expect(lanesIn(2)).toEqual({
      groups: [id("a2")],
      lanes: [[id("b2"), "ended"]],
    });
  });
});

describe("attemptView on a run from before attempts", () => {
  const legacy = buildVisit({
    id: id("1"),
    nodeId: "review",
    status: "superseded",
  });
  const current = buildVisit({ id: id("2"), nodeId: "review" });

  test("attempt 1 shows its superseded rows, still superseded", () => {
    const execution = buildRunExecution({
      id: RUN_ID,
      attempts: [buildRunAttempt({ number: 1 })],
      visits: [legacy, current],
    });
    expect(attemptView(execution, 1).execution.visits).toEqual([
      legacy,
      current,
    ]);
    expect(lastAttemptShowing(execution, legacy)).toBe(1);
  });

  test("a later attempt leaves them out", () => {
    const execution = buildRunExecution({
      id: RUN_ID,
      attemptNumber: 2,
      attempts: [
        buildRunAttempt({ number: 1 }),
        buildRunAttempt({ number: 2 }),
      ],
      visits: [legacy, current],
    });
    expect(shownIds(execution, 1)).toEqual([id("1"), id("2")]);
    expect(shownIds(execution, 2)).toEqual([id("2")]);
    expect(lastAttemptShowing(execution, legacy)).toBe(1);
  });

  test("a run that lists no attempts is its one latest attempt", () => {
    const execution = buildRunExecution({
      id: RUN_ID,
      visits: [legacy, current],
    });
    const view = attemptView(execution, 1);
    expect(view).toMatchObject({ number: 1, latest: true });
    expect(view.execution).toEqual(execution);
  });

  test("a queued first attempt hasn't started", () => {
    const execution = buildRunExecution({
      id: RUN_ID,
      startedAt: null,
      attempts: [buildRunAttempt({ number: 1, status: "active" })],
    });
    expect(attemptView(execution, 1).execution.startedAt).toBeNull();
  });
});
