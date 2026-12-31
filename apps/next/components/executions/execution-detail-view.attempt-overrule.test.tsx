import { describe, expect, test } from "bun:test";
import type { NodeVisitContract } from "@scarn/api/frontend-contracts";
import {
  buildExecution,
  fx,
  reviewVisitId,
} from "./execution-detail-view-fixtures";
import {
  WRITER,
  flushAsyncWork,
  renderDetailView,
  rerenderDetailView,
  setUpDetailViewTests,
  waitFor,
} from "./execution-detail-view-fixtures-dom";
import {
  buildRunAttempt,
  buildRunVersion,
  buildVisit,
} from "./execution-detail-view.test-helpers";

const when = { path: "result.ok", op: "equal", value: true };
const base = buildRunVersion();
const version = {
  ...base,
  definition: {
    ...base.definition,
    nodes: {
      ...(base.definition["nodes"] as Record<string, unknown>),
      review: {
        kind: "step",
        step: "review",
        title: "Review",
        next: {
          routes: [{ when, to: "approve", label: "Ship it" }],
          otherwise: { to: "stop", label: "Fix it" },
          overridable: true,
        },
      },
      stop: { kind: "fail", title: "Stopped" },
    },
  },
};

describe("ExecutionDetailView attempts", () => {
  setUpDetailViewTests();

  test("an earlier attempt offers no overrule, though the latest does", async () => {
    const base = buildExecution();
    const reviewed = base.visits.find((visit) => visit.id === reviewVisitId);
    if (!reviewed) throw new Error("review visit missing");
    const review: NodeVisitContract = {
      ...reviewed,
      routing: {
        checked: [],
        taken: [{ kind: "otherwise", index: 0 }],
        overrules: [],
      },
    };
    const stop = (id: string) =>
      buildVisit({
        id,
        nodeId: "stop",
        nodeKind: "fail",
        fromVisitId: review.id,
        transition: { kind: "otherwise", index: 0 },
        status: "failed",
      });
    fx.currentVersion = () => version;
    fx.currentExecution = {
      ...base,
      runStatus: "failed",
      status: "failed",
      endNodeId: "stop",
      attemptNumber: 2,
      attempts: [1, 2].map((number) =>
        buildRunAttempt({ number, status: "failed", endNodeId: "stop" }),
      ),
      visits: [
        review,
        {
          ...stop("019e9a92-b432-73e8-9341-3519156fa713"),
          status: "superseded",
          supersededInAttempt: 2,
          statusBeforeSuperseded: "failed",
        },
        {
          ...stop("019e9a92-b432-73e8-9341-3519156fa714"),
          attemptNumber: 2,
        },
      ],
    };
    fx.currentSearchParamsString = "attempt=1&step=review&view=io";
    const view = renderDetailView(WRITER);
    await waitFor(() => {
      expect(view.getByText(/Earlier attempts are read-only/)).toBeTruthy();
    });
    expect(view.queryByRole("button", { name: "Overrule…" })).toBeNull();

    fx.currentSearchParamsString = "step=review";
    rerenderDetailView(view, WRITER);
    await waitFor(() => {
      expect(view.getByText("Ended at Stopped by rule.")).toBeTruthy();
    });
    expect(
      view.getAllByRole("button", { name: "Overrule…" }).length,
    ).toBeGreaterThan(0);
    await flushAsyncWork();
  });
});
