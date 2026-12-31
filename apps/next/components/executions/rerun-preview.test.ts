import { describe, expect, test } from "bun:test";
import type {
  PipelineExecutionContract,
  PipelineVersionContract,
} from "@scarn/api/frontend-contracts";
import { buildRunExecution } from "./execution-detail-view.test-helpers";
import { rerunPreview, type RerunPreviewStep } from "./rerun-preview";
import {
  groupOf,
  itemsRun,
  laneOf,
  loopRun,
  sideLaneRun,
  versionWith,
  visitNamed,
  visitOf,
} from "./rerun-preview.test-helpers";

const lines = (steps: readonly RerunPreviewStep[]) =>
  steps.map(({ title, labels }) =>
    labels.length > 0 ? `${title}: ${labels.join(", ")}` : title,
  );

function previewFrom(
  run: {
    execution: PipelineExecutionContract;
    version: PipelineVersionContract | null;
  },
  name: string,
) {
  const preview = rerunPreview(
    run.execution,
    run.version,
    visitNamed(run.execution, name),
  );
  return {
    attempt: preview.attemptNumber,
    runsAgain: lines(preview.runsAgain),
    asksAgain: lines(preview.asksAgain),
    carriedForward: lines(preview.carriedForward),
    approximate: preview.approximate,
  };
}

describe("rerunPreview", () => {
  test("from the first step, everything runs again", () => {
    expect(previewFrom(itemsRun(), "plan")).toEqual({
      attempt: 3,
      runsAgain: [
        "Plan",
        "Edit file: Item 1, Item 2",
        "Check edit: Item 1, Item 2",
        "Ship",
      ],
      asksAgain: ["Approve edits"],
      carriedForward: [],
      approximate: false,
    });
  });

  test("in a lane, the other lanes are carried and the merge runs again", () => {
    expect(previewFrom(itemsRun(), "check-0")).toMatchObject({
      runsAgain: ["Check edit: Item 1", "Ship"],
      asksAgain: ["Approve edits"],
      carriedForward: [
        "Plan",
        "Edit file: Item 1, Item 2",
        "Check edit: Item 2",
      ],
    });
  });

  test("from a merge, every lane is carried", () => {
    expect(previewFrom(itemsRun(), "approve")).toMatchObject({
      runsAgain: ["Ship"],
      asksAgain: ["Approve edits"],
      carriedForward: [
        "Plan",
        "Edit file: Item 1, Item 2",
        "Check edit: Item 1, Item 2",
      ],
    });
  });

  test("after a merge, the approval before it is carried", () => {
    expect(previewFrom(itemsRun(), "ship")).toMatchObject({
      runsAgain: ["Ship"],
      asksAgain: [],
      carriedForward: [
        "Plan",
        "Edit file: Item 1, Item 2",
        "Check edit: Item 1, Item 2",
        "Approve edits",
      ],
    });
  });

  test("a lane that can't reach the merge leaves it in place", () => {
    expect(previewFrom(sideLaneRun(), "notify")).toMatchObject({
      runsAgain: ["Notify"],
      carriedForward: ["Split", "Fix", "Report"],
    });
    expect(previewFrom(sideLaneRun(), "fix")).toMatchObject({
      runsAgain: ["Fix", "Report"],
      carriedForward: ["Split", "Notify"],
    });
  });

  test("without the pipeline version, a merge is assumed to run again", () => {
    const { execution } = sideLaneRun();
    expect(previewFrom({ execution, version: null }, "notify")).toEqual({
      attempt: 2,
      runsAgain: ["notify", "report"],
      asksAgain: [],
      carriedForward: ["split", "fix"],
      approximate: true,
    });
    expect(
      previewFrom({ execution, version: null }, "report").approximate,
    ).toBe(false);
  });

  test("in a loop, a step can both run again and be carried", () => {
    expect(previewFrom(loopRun(), "fix")).toMatchObject({
      runsAgain: ["Fix", "Review: Visit 2", "Ship"],
      asksAgain: ["Which release?"],
      carriedForward: ["Review: Visit 1"],
    });
  });

  test("says what a repeated wait asks for", () => {
    const { execution, version } = loopRun();
    const asked = rerunPreview(
      execution,
      version,
      visitNamed(execution, "ask"),
    ).asksAgain;
    expect(asked.map((entry) => entry.waitFor)).toEqual(["reply"]);
  });

  test("superseded visits don't count, and don't lead anywhere", () => {
    const { execution, version } = loopRun();
    const visits = execution.visits.map((visit) =>
      visit === visitNamed(execution, "review-2")
        ? { ...visit, status: "superseded" as const }
        : visit,
    );
    expect(
      previewFrom({ execution: { ...execution, visits }, version }, "fix"),
    ).toMatchObject({
      runsAgain: ["Fix"],
      asksAgain: [],
      carriedForward: ["Review", "Which release?", "Ship"],
    });
  });

  test("a carried step that didn't succeed says so", () => {
    const { execution, version } = itemsRun();
    const visits = execution.visits.map((visit) =>
      visit === visitNamed(execution, "check-1")
        ? { ...visit, status: "failed" as const }
        : visit,
    );
    expect(
      previewFrom({ execution: { ...execution, visits }, version }, "ship")
        .carriedForward,
    ).toContain("Check edit: Item 1, Item 2 failed");
  });

  test("steps can follow a target that ended the last attempt", () => {
    const { execution, version } = itemsRun();
    const failedAt = (name: string) => {
      const index = execution.visits.indexOf(visitNamed(execution, name));
      const visits = execution.visits.slice(0, index + 1);
      return rerunPreview(
        { ...execution, visits },
        version,
        visitNamed(execution, name),
      );
    };
    expect(failedAt("approve")).toMatchObject({
      runsAgain: [],
      mayDiffer: true,
    });
    expect(failedAt("ship").mayDiffer).toBe(false);
  });

  test("tells apart a lane's repeated visits to one step", () => {
    const { execution, version } = itemsRun();
    const visits = [
      ...execution.visits,
      visitOf("edit-0b", "edit", { from: "check-0", lane: "lane-0" }),
    ];
    expect(
      previewFrom({ execution: { ...execution, visits }, version }, "check-0"),
    ).toMatchObject({
      runsAgain: ["Check edit: Item 1", "Ship", "Edit file: Item 1 visit 2"],
      carriedForward: [
        "Plan",
        "Edit file: Item 1 visit 1, Item 2",
        "Check edit: Item 2",
      ],
    });
  });

  test("in nested lanes, only the merges on the way out run again", () => {
    const version = versionWith("plan", {
      plan: {
        kind: "step",
        step: "plan",
        next: { routes: [{ to: "area", each: { over: "result.areas" } }] },
      },
      area: {
        kind: "step",
        step: "area",
        next: { routes: [{ to: "file", each: { over: "result.files" } }] },
      },
      file: {
        kind: "step",
        step: "file",
        next: { routes: [{ to: "join", partial: true }] },
      },
      join: {
        kind: "step",
        step: "join",
        next: { routes: [{ to: "report", partial: true }] },
      },
      report: { kind: "step", step: "report" },
    });
    const execution = buildRunExecution({
      id: "019e0000-0000-7000-8000-0000000000fe",
      visits: [
        visitOf("plan", "plan"),
        visitOf("area-0", "area", { from: "plan", lane: "outer-0" }),
        visitOf("area-1", "area", { from: "plan", lane: "outer-1" }),
        visitOf("file-00", "file", { from: "area-0", lane: "in-00" }),
        visitOf("file-01", "file", { from: "area-0", lane: "in-01" }),
        visitOf("file-10", "file", { from: "area-1", lane: "in-10" }),
        visitOf("join-0", "join", { group: "inner-0", lane: "outer-0" }),
        visitOf("join-1", "join", { group: "inner-1", lane: "outer-1" }),
        visitOf("report", "report", { group: "outer" }),
      ],
      laneGroups: [
        groupOf("outer", "plan"),
        groupOf("inner-0", "area-0", { parentLane: "outer-0" }),
        groupOf("inner-1", "area-1", { parentLane: "outer-1", laneCount: 1 }),
      ],
      lanes: [
        laneOf("outer-0", "outer", 0),
        laneOf("outer-1", "outer", 1),
        laneOf("in-00", "inner-0", 0),
        laneOf("in-01", "inner-0", 1),
        laneOf("in-10", "inner-1", 0),
      ],
    });
    expect(previewFrom({ execution, version }, "file-00")).toMatchObject({
      runsAgain: ["file: Item 1 › Item 1", "join: Item 1", "report"],
      carriedForward: [
        "plan",
        "area: Item 1, Item 2",
        "file: Item 1 › Item 2, Item 2 › Item 1",
        "join: Item 2",
      ],
    });
  });
});
