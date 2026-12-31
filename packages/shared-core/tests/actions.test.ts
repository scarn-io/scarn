import { describe, expect, test } from "bun:test";
import {
  ActionError,
  actionErrorKind,
  unwrapAction,
} from "../src/lib/action-error";
import type { RunVisit, RunWithVisits } from "../src/lib/run-api-types";
import { planRerun } from "../src/run-actions";
import { makeRunDetail, makeRunVisit } from "./run-fixtures";

const visit = (
  id: string,
  nodeId: string,
  status: RunVisit["status"],
  createdAt: string,
  nodeKind: RunVisit["nodeKind"] = "step",
): RunVisit => makeRunVisit({ id, nodeId, nodeKind, status, createdAt });

const run: RunWithVisits = makeRunDetail({
  id: "run-1",
  workItemId: "wi-1",
  workItemTitle: "Fix login",
  pipelineDefinitionId: "pd-1",
  pipelineDefinitionVersionId: "pdv-1",
  runStatus: "failed",
  status: "failed",
  visits: [
    visit("b2", "build", "failed", "2026-01-02"),
    visit("b1", "build", "superseded", "2026-01-01"),
    visit("f1", "end", "failed", "2026-01-03", "fail"),
    visit("t1", "test", "succeeded", "2026-01-04"),
  ],
});

describe("actionErrorKind", () => {
  test("maps HTTP statuses to action kinds", () => {
    expect(
      [404, 401, 403, 409, 400, 422, 500].map((status) =>
        actionErrorKind(status),
      ),
    ).toEqual([
      "not_found",
      "forbidden",
      "forbidden",
      "conflict",
      "rejected",
      "rejected",
      "failed",
    ]);
  });

  test("unwrapAction throws the API's detail under what was attempted", () => {
    expect(() => {
      unwrapAction<string>("cancel Task t", {
        data: undefined,
        error: { status: 422, detail: "Already ended." },
      });
    }).toThrow(
      new ActionError("rejected", "Could not cancel Task t: Already ended."),
    );
  });
});

describe("planRerun", () => {
  const failedRun = (visits: RunVisit[]) => () =>
    planRerun({ ...run, visits }, { kind: "failed" });

  test("--step resolves the attempt like runs thread", () => {
    expect(
      planRerun(run, { kind: "step", stepKey: "build", attempt: 1 }),
    ).toMatchObject({
      stepKey: "build",
      visit: { id: "b1" },
      attemptNumber: 1,
    });
  });

  test("--failed picks the one failed step visit, with its attempt number", () => {
    expect(planRerun(run, { kind: "failed" })).toMatchObject({
      stepKey: "build",
      visit: { id: "b2" },
      attemptNumber: 2,
    });
  });

  test("--failed with several failed steps is rejected, listing a command for each", () => {
    expect(
      failedRun([
        visit("t1", "test", "failed", "2026-01-02"),
        visit("b1", "build", "failed", "2026-01-01"),
      ]),
    ).toThrow(
      new ActionError(
        "rejected",
        [
          "--failed can rerun only one failed step for now, and pipeline run run-1 has 2. Rerun one of them with --step:",
          "  scarn runs rerun run-1 --step build",
          "  scarn runs rerun run-1 --step test",
        ].join("\n"),
      ),
    );
  });

  test("--failed names the attempt when the same step failed twice", () => {
    expect(
      failedRun([
        visit("b1", "build", "failed", "2026-01-01"),
        visit("b2", "build", "failed", "2026-01-02"),
      ]),
    ).toThrow(
      "  scarn runs rerun run-1 --step build --attempt 1\n  scarn runs rerun run-1 --step build --attempt 2",
    );
  });

  test("--failed names the attempt when --step alone would pick a later visit", () => {
    expect(
      failedRun([
        visit("b1", "build", "failed", "2026-01-01"),
        visit("b2", "build", "succeeded", "2026-01-02"),
        visit("t1", "test", "failed", "2026-01-03"),
      ]),
    ).toThrow(
      "  scarn runs rerun run-1 --step build --attempt 1\n  scarn runs rerun run-1 --step test",
    );
  });

  test("--failed with nothing failed is rejected", () => {
    const passing = { ...run, visits: [visit("t1", "test", "succeeded", "x")] };
    expect(() => planRerun(passing, { kind: "failed" })).toThrow(
      "Pipeline run run-1 has no failed steps to rerun.",
    );
  });
});
