import { describe, expect, test } from "bun:test";
import type {
  AttemptSnapshot,
  RunState,
} from "@/pipeline-executions/pipeline-run/domain/engine/types";
import { type RunSimulator } from "./engine-harness";
import {
  cancel,
  firstVisit,
  startsOf,
  failedReproduction,
  finishedItems,
  atSummarise,
} from "./engine-fixtures-attempts";
import { finishedTriage, route } from "./engine-fixtures-overrule-all";

/** `entry` without `keys`. */
const omit = (entry: object, keys: readonly string[]) =>
  Object.fromEntries(
    Object.entries(entry).filter(([key]) => !keys.includes(key)),
  );

const FIXED_LANE_FIELDS = [
  "id",
  "laneGroupId",
  "index",
  "item",
  "route",
  "origin",
];

/** The run's outcome and lane state in `state`, as an attempt's snapshot records them. */
const snapshotIn = (state: RunState) => ({
  ...omit(state.run, ["id", "attemptNumber"]),
  lanes: {
    laneGroups: Object.fromEntries(
      state.laneGroups.map(({ id, status, laneCount }) => [
        id,
        { status, laneCount },
      ]),
    ),
    lanes: Object.fromEntries(
      state.lanes.map((lane) => [lane.id, omit(lane, FIXED_LANE_FIELDS)]),
    ),
  },
});

/** Acts on a settled run and checks the snapshot is the state it ended in. */
function expectSnapshotKept(run: RunSimulator, act: () => void) {
  const before = structuredClone(snapshotIn(run.state));
  act();
  const previous = startsOf(run)[0]?.previous as AttemptSnapshot;
  expect<object>(previous).toEqual(before);
  expect(snapshotIn(run.state)).not.toEqual(before);
  return previous;
}

describe("decide: the previous attempt's snapshot", () => {
  test("keeps the error a rerun clears", () => {
    const { run, visitId } = failedReproduction();
    const before = expectSnapshotKept(run, () => run.rerun(visitId));
    expect(before).toMatchObject({
      status: "failed",
      error: { message: "boom" },
    });
    expect(before.completedAt).not.toBeNull();
    expect(run.state.run).toMatchObject({ error: null, completedAt: null });
  });

  test("keeps the output a rerun clears", () => {
    const run = finishedItems();
    Object.assign(run.state.run, { output: { reply: { text: "first" } } });
    const before = expectSnapshotKept(run, () =>
      run.rerun(firstVisit(run, "open-pr").id),
    );
    expect(before.output).toEqual({ reply: { text: "first" } });
    expect(run.state.run.output).toBeNull();
  });

  test("keeps who cancelled the run", () => {
    const { run } = atSummarise();
    cancel(run);
    const before = expectSnapshotKept(run, () =>
      run.rerun(firstVisit(run, "summarise").id),
    );
    expect(before).toMatchObject({
      status: "cancelled",
      cancelledByUserId: "canceller",
    });
    expect(run.state.run.cancelledByUserId).toBeNull();
  });

  test("keeps a lane's arrival after the lane is rerun", () => {
    const run = finishedItems();
    const review = firstVisit(run, "review-edit");
    const merge = firstVisit(run, "approve-reviews");
    const before = expectSnapshotKept(run, () => run.rerun(review.id));
    expect(before.lanes.lanes[review.laneId as string]).toEqual({
      status: "arrived",
      arrivedAtNodeId: "approve-reviews",
      arrivalArgs: { reviews: [{ approved: true, confidence: 0.9 }] },
      arrivedFromVisitId: review.id,
      arrivalTransition: { kind: "route", index: 0 },
      mergedIntoVisitId: merge.id,
    });
    expect(Object.values(before.lanes.laneGroups)).toEqual([
      { status: "merged", laneCount: 2 },
    ]);
  });

  test("keeps the merge visit after the merge is rerun", () => {
    const run = finishedItems();
    const merge = firstVisit(run, "approve-reviews");
    const before = expectSnapshotKept(run, () => run.rerun(merge.id));
    expect(
      Object.values(before.lanes.lanes).map((lane) => lane.mergedIntoVisitId),
    ).toEqual([merge.id, merge.id]);
  });

  test("leaves out the lanes a rerun of the split adds", () => {
    const run = finishedItems();
    const before = expectSnapshotKept(run, () => {
      run.rerun(firstVisit(run, "plan-changes").id);
    });
    run.succeed("plan-changes", { files: ["z"], summary: "t", count: 1 });
    expect(run.state.lanes).toHaveLength(3);
    expect(Object.keys(before.lanes.lanes)).toHaveLength(2);
  });

  test("keeps the lane count an overrule changes", () => {
    const { run, visitId } = finishedTriage();
    const groupId = run.state.laneGroups[0]?.id as string;
    const before = expectSnapshotKept(run, () =>
      run.overrule(visitId, [route(0), route(2), route(3)]),
    );
    expect(before.lanes.laneGroups[groupId]?.laneCount).toBe(4);
    expect(run.state.laneGroups[0]?.laneCount).toBe(3);
  });
});
