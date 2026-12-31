import { describe, expect, test } from "bun:test";
import { CLASSIFIED } from "./engine-fixtures-all";
import { refusal } from "./engine-fixtures-overrule";
import {
  classifiedRun,
  finishedTriage,
  finishTriage,
  OTHERWISE,
  overridableTriage,
  pickedFork,
  route,
  splitLanes,
} from "./engine-fixtures-overrule-all";

const bug = { ...CLASSIFIED, category: "bug", duplicateCount: 0 };
const bugNoPages = { ...bug, affectedPages: [] };

describe("decide: overrules on match all", () => {
  test("adding a lane carries the other lanes forward", () => {
    const { run, visitId } = finishedTriage(bug);
    const carried = run.state.visits.filter((visit) => visit.id !== visitId);
    run.overrule(visitId, [route(0), route(2), route(3)]);
    expect(run.cancelledTasks()).toEqual([]);
    expect(
      run.state.visits.filter((visit) =>
        carried.some((entry) => entry.id === visit.id),
      ),
    ).toEqual(carried);
    expect(run.open("link-duplicates").input).toEqual({ ids: ["d1"] });
    expect(run.state.laneGroups[0]?.laneCount).toBe(3);
    expect(splitLanes(run).at(-1)).toMatchObject({
      index: 3,
      origin: "split",
      route: route(3),
      status: "active",
    });
    expect(run.visits("classify-issue")[0]?.routing).toMatchObject({
      taken: [route(0), route(2), route(3)],
      overrules: [
        { from: [route(0), route(2)], to: [route(0), route(2), route(3)] },
      ],
    });
  });

  test("removing a lane no merge used only touches that lane, and the run finishes again", () => {
    const { run, visitId } = finishedTriage();
    run.overrule(visitId, [route(0), route(1), route(2)]);
    expect(run.cancelledTasks()).toEqual([]);
    expect(
      run.state.visits
        .filter((visit) => visit.status === "superseded")
        .map((visit) => visit.nodeId),
    ).toEqual(["link-duplicates"]);
    expect(splitLanes(run)[3]?.status).toBe("cancelled");
    expect(run.state.laneGroups[0]?.laneCount).toBe(3);
    expect(run.queued()).toEqual([]);
    expect(run.state.run).toMatchObject({
      status: "succeeded",
      attemptNumber: 2,
    });
  });

  test("a lane added after a partial merge fired supersedes it, and it fires again", () => {
    const { run, visitId } = finishedTriage(bugNoPages);
    const first = run.visits("write-failing-test")[0];
    run.overrule(visitId, [route(0), route(1)]);
    expect(run.visits("write-failing-test")[0]?.status).toBe("superseded");
    expect(run.visits("add-to-backlog")[0]?.status).toBe("superseded");
    expect(
      run.state.lanes.find((lane) => lane.id === first?.laneId)?.status,
    ).toBe("cancelled");
    expect(splitLanes(run)[0]?.status).toBe("arrived");
    run.succeed("notify-security", { notified: true });
    expect(run.visits("write-failing-test", { status: "active" })).toEqual([]);
    run.decide("security-sign-off", "approve", "no data leak");
    expect(run.open("write-failing-test").input).toEqual({
      observedBehavior: "500 on pay",
      securityNotes: "no data leak",
    });
  });

  test("after the run finished: the closing merge and what followed run again", () => {
    const { run, visitId } = classifiedRun(bugNoPages);
    run.succeed("reproduce-in-browser", {
      reproduced: true,
      observedBehavior: "500 on pay",
    });
    run.succeed("add-to-backlog", { ok: true });
    run.succeed("write-failing-test", { testPath: "tests/pay.test.ts" });
    run.succeed("summarise", { urgent: false, text: "done" });
    run.succeed("open-pr", { ok: true });
    run.succeed("update-tracker", { ok: true });
    expect(run.state.run.status).toBe("succeeded");
    run.overrule(visitId, [route(0), route(1)]);
    expect(run.state.run).toMatchObject({
      status: "active",
      endNodeId: null,
    });
    expect(run.state.laneGroups[0]?.status).toBe("open");
    for (const node of ["write-failing-test", "summarise", "open-pr"]) {
      expect(run.visits(node).map((visit) => visit.status)).toEqual([
        "superseded",
      ]);
    }
    run.succeed("notify-security", { notified: true });
    run.decide("security-sign-off", "approve", "no data leak");
    run.succeed("write-failing-test", { testPath: "tests/again.test.ts" });
    expect(run.open("summarise").input).toEqual({
      failingTest: "tests/again.test.ts",
      screenshots: [],
    });
    run.succeed("summarise", { urgent: false, text: "again" });
    run.succeed("open-pr", { ok: true });
    run.succeed("update-tracker", { ok: true });
    expect(run.state.run.status).toBe("succeeded");
  });

  test("removing a lane that went into a merge fires the merge again straight away", () => {
    const { run, visitId } = finishedTriage();
    run.overrule(visitId, [route(0), route(2), route(3)]);
    expect(run.visits("security-sign-off")[0]?.status).toBe("superseded");
    expect(run.open("write-failing-test").input).toEqual({
      observedBehavior: "500 on pay",
    });
  });

  test("an added each route spawns its item lanes, which merge", () => {
    const { run, visitId } = finishedTriage(bug);
    run.overrule(visitId, [route(0), OTHERWISE]);
    expect(
      run.visits("capture-screenshot", { status: "superseded" }),
    ).toHaveLength(2);
    finishTriage(run);
    run.overrule(visitId, [route(0), route(2)]);
    expect(run.visits("add-to-backlog")[0]?.status).toBe("superseded");
    expect(run.open("capture-screenshot", 1).input).toEqual({ url: "/pay" });
    run.succeed("capture-screenshot", { url: "s/cart.png" }, { item: 0 });
    run.succeed("capture-screenshot", { url: "s/pay.png" }, { item: 1 });
    expect(run.open("summarise").input).toEqual({
      failingTest: "tests/pay.test.ts",
      screenshots: ["s/cart.png", "s/pay.png"],
    });
    expect(
      run
        .visits("classify-issue")[0]
        ?.routing?.overrules?.map((overrule) => overrule.from),
    ).toEqual([
      [route(0), route(2)],
      [route(0), OTHERWISE],
    ]);
  });
});

describe("decide: overrules on match all, otherwise", () => {
  test("turning every conditional route off switches otherwise on", () => {
    const { run, visitId } = finishedTriage(bug);
    run.overrule(visitId, [route(0), OTHERWISE]);
    expect(run.open("add-to-backlog").input).toEqual({
      summary: "Checkout crashes",
    });
    expect(
      run.visits("capture-screenshot").map((visit) => visit.status),
    ).toEqual(["superseded", "superseded"]);
  });

  test("turning one on switches otherwise off", () => {
    const { run, visitId } = finishedTriage(bugNoPages);
    run.overrule(visitId, [route(0), route(3)]);
    expect(run.visits("add-to-backlog")[0]?.status).toBe("superseded");
    expect(run.open("link-duplicates").status).toBe("active");
  });

  test("refused when otherwise isn't overridable", () => {
    const document = overridableTriage({ routes: [1, 2, 3], otherwise: false });
    const { run, visitId } = classifiedRun(bugNoPages, document);
    const error = refusal(() => run.overrule(visitId, [route(0), route(3)]));
    expect(error.code).toBe("route_not_overridable");
    expect(error.meta).toEqual({ routes: [OTHERWISE] });
  });

  test("refused when otherwise disagrees with the rest", () => {
    const { run, visitId } = classifiedRun(bugNoPages);
    expect(
      refusal(() => run.overrule(visitId, [route(0), route(3), OTHERWISE]))
        .code,
    ).toBe("route_set_invalid");
    expect(refusal(() => run.overrule(visitId, [route(0)])).code).toBe(
      "route_set_invalid",
    );
  });
});

describe("decide: overrules on match all, refusals", () => {
  test("a route without when left out of the set", () => {
    const { run, visitId } = classifiedRun();
    const error = refusal(() =>
      run.overrule(visitId, [route(1), route(2), route(3)]),
    );
    expect(error.code).toBe("route_set_invalid");
    expect(run.state.lanes.every((lane) => lane.status !== "cancelled")).toBe(
      true,
    );
  });

  test("a route that isn't overridable", () => {
    const document = overridableTriage({ routes: [1], otherwise: true });
    const { run, visitId } = classifiedRun(CLASSIFIED, document);
    const error = refusal(() => run.overrule(visitId, [route(0), route(1)]));
    expect(error.code).toBe("route_not_overridable");
    expect(error.meta).toEqual({ routes: [route(2), route(3)] });
  });

  test("a failed group", () => {
    const { run, visitId } = classifiedRun();
    run.succeed("reproduce-in-browser", {
      reproduced: false,
      observedBehavior: "fine",
    });
    expect(run.state.laneGroups[0]?.status).toBe("failed");
    expect(refusal(() => run.overrule(visitId, [route(0)])).code).toBe(
      "invalid_visit_state",
    );
  });
});

describe("decide: overrules on match all, lane counts", () => {
  test("turning every route off with no otherwise ends the lanes and the run", () => {
    const { run, visitId } = pickedFork(
      { merge: false, otherwise: false },
      { left: true, right: true },
    );
    run.succeed("left", { v: "l" });
    run.succeed("right", { v: "r" });
    run.overrule(visitId, []);
    expect(run.laneStatuses()).toEqual(["cancelled", "cancelled"]);
    expect(run.state.laneGroups[0]).toMatchObject({
      laneCount: 0,
      status: "merged",
    });
    expect(run.state.run).toMatchObject({
      status: "succeeded",
      endNodeId: "pick",
    });
  });

  test("a lane added to a split that took no routes reopens the finished run", () => {
    const { run, visitId } = pickedFork(
      { merge: false, otherwise: false },
      { left: false, right: false },
    );
    expect(run.state.run.status).toBe("succeeded");
    run.overrule(visitId, [route(1)]);
    expect(run.state.run.status).toBe("active");
    expect(run.state.laneGroups[0]).toMatchObject({
      laneCount: 1,
      status: "open",
    });
    run.succeed("right", { v: "r" });
    expect(run.state.run).toMatchObject({
      status: "succeeded",
      endNodeId: null,
    });
  });

  test("percent toleratedFailures uses the new laneCount", () => {
    const { run, visitId } = finishedTriage();
    Object.assign(run.state.laneGroups[0] ?? {}, {
      toleratedFailures: { percent: 34 },
    });
    run.overrule(visitId, [route(0), route(2)]);
    expect(run.state.laneGroups[0]?.laneCount).toBe(2);
    finishTriage(run);
    run.rerun(run.visits("reproduce-in-browser")[0]?.id as string);
    run.succeed("reproduce-in-browser", {
      reproduced: false,
      observedBehavior: "fine",
    });
    expect(run.state.run).toMatchObject({
      status: "failed",
      error: { name: "Scarn.LanesFailed", message: "1 of 2 lanes failed" },
    });
  });
});
