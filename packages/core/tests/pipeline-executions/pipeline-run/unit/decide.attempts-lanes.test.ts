import { describe, expect, test } from "bun:test";
import type { Visit } from "@/pipeline-executions/pipeline-run/domain/engine/types";
import { clone, type Doc } from "./engine-fixtures";
import { CLASSIFIED, triageDocument } from "./engine-fixtures-all";
import {
  cancel,
  firstVisit,
  startsOf,
  itemsRun,
  finishLane,
  atSummarise,
} from "./engine-fixtures-attempts";
import { nextOf, refusal, type Json } from "./engine-fixtures-overrule";
import {
  classifiedRun,
  finishedTriage,
  finishTriage,
  OTHERWISE,
  route,
} from "./engine-fixtures-overrule-all";

describe("decide: rerunning a cancelled run", () => {
  test("from a top-level step before a split, it finishes", () => {
    const { run, visitId } = classifiedRun();
    run.succeed("notify-security", { notified: true });
    cancel(run);
    run.rerun(visitId);
    expect(run.state.run).toMatchObject({
      status: "active",
      cancelledByUserId: null,
      completedAt: null,
    });
    run.succeed("classify-issue", CLASSIFIED);
    finishTriage(run);
    expect(run.state.run.status).toBe("succeeded");
    expect(run.state.laneGroups[0]?.status).toBe("open");
  });

  test("from a top-level merge, it finishes and leaves the cancelled lane as it was", () => {
    const { run } = atSummarise();
    const duplicates = run.open("link-duplicates");
    const merge = run.open("summarise");
    cancel(run);
    run.rerun(merge.id, "shorter please");
    expect(run.open("summarise").input).toEqual(merge.input);
    finishTriage(run);
    expect(run.state.run.status).toBe("succeeded");
    expect(firstVisit(run, "link-duplicates").status).toBe("cancelled");
    expect(
      run.state.lanes.find((lane) => lane.id === duplicates.laneId)?.status,
    ).toBe("cancelled");
  });

  test("refused in a lane, even one that had arrived", () => {
    const run = itemsRun();
    finishLane(run, 0);
    cancel(run);
    expect(run.laneStatuses()).toEqual(["arrived", "cancelled"]);
    for (const visit of [
      firstVisit(run, "review-edit"),
      run.visits("edit-file", { item: 1 })[0] as Visit,
    ]) {
      for (const message of [undefined, "again"]) {
        const error = refusal(() => run.rerun(visit.id, message));
        expect(error.code).toBe("invalid_visit_state");
        expect(error.message).toContain("cancelled run");
      }
    }
    expect(run.state.run.status).toBe("cancelled");
  });
});

/**
 * The triage example where nothing after `capture-screenshot` merges, and
 * `link-duplicates` goes on to an overridable choice.
 */
function sideLanes(): Doc {
  const document = clone(triageDocument());
  const classify = nextOf(document, "classify-issue");
  classify["overridable"] = true;
  (classify.routes[2] as Json)["when"] = {
    path: "result.category",
    op: "equal",
    value: "bug",
  };
  delete document.nodes["capture-screenshot"]?.["next"];
  nextOf(document, "write-failing-test").routes[0] = {
    to: "summarise",
    args: { failingTest: "result.testPath", screenshots: { value: [] } },
  };
  document.nodes["file-duplicate"] = { kind: "step", step: "add-to-backlog" };
  (document.nodes["link-duplicates"] as Json)["next"] = {
    overridable: true,
    routes: [
      {
        when: { path: "result.linked", op: "greaterThan", value: 0 },
        to: "file-duplicate",
        args: { summary: "nodes.classify-issue.result.summary" },
      },
    ],
    otherwise: { to: "not-reproduced" },
  };
  return document;
}

describe("decide: a failed run's cancelled lanes", () => {
  function failedAtSummarise() {
    const { run } = classifiedRun(
      { ...CLASSIFIED, category: "bug" },
      sideLanes(),
    );
    run.succeed("capture-screenshot", { url: "s/cart.png" }, { item: 0 });
    run.succeed("link-duplicates", { linked: 1 });
    run.succeed("reproduce-in-browser", {
      reproduced: true,
      observedBehavior: "500",
    });
    run.succeed("write-failing-test", { testPath: "a.test.ts" });
    run.fail("summarise");
    expect(run.state.run.status).toBe("failed");
    return run;
  }

  test("a rerun or an overrule in one is refused", () => {
    const run = failedAtSummarise();
    const { id } = firstVisit(run, "link-duplicates");
    for (const act of [
      () => run.rerun(id),
      () => run.overrule(id, [OTHERWISE]),
    ]) {
      const error = refusal(act);
      expect(error.code).toBe("invalid_visit_state");
      expect(error.message).toContain("lane that was cancelled");
    }
  });

  test("a rerun in a lane nested in one is refused", () => {
    const run = failedAtSummarise();
    const capture = firstVisit(run, "capture-screenshot");
    expect(
      run.state.lanes.find((lane) => lane.id === capture.laneId)?.status,
    ).toBe("ended");
    const error = refusal(() => run.rerun(capture.id));
    expect(error.code).toBe("invalid_visit_state");
    expect(error.message).toContain("lane that was cancelled");
  });

  test("a rerun outside them finishes the run", () => {
    const run = failedAtSummarise();
    run.rerun(firstVisit(run, "summarise").id);
    finishTriage(run);
    expect(run.state.run.status).toBe("succeeded");
  });
});

describe("decide: an overrule that leaves nothing to run", () => {
  function withoutPages() {
    return finishedTriage(
      { ...CLASSIFIED, category: "bug", affectedPages: [] },
      sideLanes(),
    );
  }

  test("removing a lane with no items ends the attempt at once", () => {
    const { run, visitId } = withoutPages();
    Object.assign(run.state.run, { completedAt: "2026-10-23T00:00:00Z" });
    const before = structuredClone(run.state.run);
    const visits = run.state.visits.filter((visit) => visit.id !== visitId);
    run.overrule(visitId, [route(0), route(3)]);
    const startedAt = startsOf(run)[0]?.attempt.startedAt as string;
    expect(run.state.run).toEqual({
      ...before,
      attemptNumber: 2,
      completedAt: startedAt,
    });
    expect(startedAt).not.toBe(before.completedAt as string);
    expect(startsOf(run)[0]?.previous.completedAt).toBe(before.completedAt);
    expect(run.state.visits.filter((visit) => visit.id !== visitId)).toEqual(
      visits,
    );
    expect(firstVisit(run, "classify-issue").routing?.taken).toEqual([
      route(0),
      route(3),
    ]);
  });
});
