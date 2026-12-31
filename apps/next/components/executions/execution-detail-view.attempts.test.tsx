import { beforeEach, describe, expect, test } from "bun:test";
import {
  parseUuidV7,
  type PipelineExecutionContract,
} from "@scarn/api/frontend-contracts";
import { buildRun } from "@/components/runs/runs-list-fixtures";
import {
  approveVisitId,
  buildThreadRun,
  doneVisitId,
  executionId,
  followUpTaskId,
  fx,
  reviewVisitId,
  taskId,
  userId,
} from "./execution-detail-view-fixtures";
import {
  WRITER,
  fireEvent,
  flushAsyncWork,
  renderDetailView,
  replaceMock,
  setUpDetailViewTests,
  waitFor,
  within,
} from "./execution-detail-view-fixtures-dom";
import {
  buildRunAttempt,
  buildRunExecution,
  buildVisit,
  buildVisitTask,
} from "./execution-detail-view.test-helpers";

const APPROVE_TWO_ID = "019e9a92-b432-73e8-9341-3519156fa751";
const REVIEW_TWO_ID = "019e9a92-b432-73e8-9341-3519156fa752";
const at = (second: number) =>
  `2026-06-05T12:00:${String(second).padStart(2, "0")}.000Z`;
const PERMISSIONS = [...WRITER, "comments:write"];

const replacedIn = (attempt: number) => ({
  status: "superseded" as const,
  supersededInAttempt: attempt,
  statusBeforeSuperseded: "succeeded" as const,
});

const decision = {
  nodeId: "approve",
  nodeKind: "wait" as const,
  waitFor: "decision" as const,
  actions: [{ key: "approve", label: "Approve", body: "optional" as const }],
};

/** Attempt 1 failed at `done`; attempt 2 carries `review` and waits again. */
const rerunFromApprove = (): PipelineExecutionContract =>
  buildRunExecution({
    id: executionId,
    runStatus: "waiting",
    status: "waiting",
    attemptNumber: 2,
    startedBy: { kind: "user", userId: parseUuidV7(userId), username: "me" },
    attempts: [
      buildRunAttempt({
        number: 1,
        status: "failed",
        error: { name: "ShipFailed", message: "no" },
        completedAt: at(30),
      }),
      buildRunAttempt({
        number: 2,
        status: "waiting",
        startedByUserId: parseUuidV7(userId),
        startedAt: at(40),
      }),
    ],
    visits: [
      buildVisit({
        id: reviewVisitId,
        nodeId: "review",
        tasks: [buildVisitTask({ taskId })],
        createdAt: at(1),
      }),
      buildVisit({
        ...decision,
        id: approveVisitId,
        result: { action: "approve", body: null },
        createdAt: at(11),
        ...replacedIn(2),
      }),
      buildVisit({
        id: doneVisitId,
        nodeId: "done",
        nodeKind: "succeed",
        createdAt: at(21),
        ...replacedIn(2),
      }),
      buildVisit({
        ...decision,
        id: APPROVE_TWO_ID,
        status: "waiting",
        attemptNumber: 2,
        createdAt: at(41),
      }),
    ],
  });

const lastHref = () => {
  const calls = replaceMock.mock.calls as unknown as [string][];
  return new URLSearchParams(calls.at(-1)?.[0].split("?")[1] ?? "");
};

const attemptButtons = (
  view: ReturnType<typeof renderDetailView>,
  name: string,
) => view.getAllByRole("button", { name: new RegExp(`^${name}, `) });

describe("ExecutionDetailView attempts", () => {
  setUpDetailViewTests();

  beforeEach(() => {
    fx.currentExecution = rerunFromApprove();
    fx.currentRunRow = buildRun({ status: "needs-you" });
  });

  test("a run with one attempt still shows the picker, in the header and the status line", async () => {
    fx.currentExecution = buildRunExecution({
      id: executionId,
      visits: [buildVisit({ id: reviewVisitId, nodeId: "review" })],
    });
    const view = renderDetailView(PERMISSIONS);
    await waitFor(() => {
      expect(attemptButtons(view, "Latest attempt #1")).toHaveLength(2);
    });
    await flushAsyncWork();
  });

  test("the latest attempt shows its own visits and marks the carried step", async () => {
    fx.currentSearchParamsString = "step=review";
    const view = renderDetailView(PERMISSIONS);
    await waitFor(() => {
      expect(attemptButtons(view, "Latest attempt #2")).toHaveLength(2);
    });
    const bar = within(view.getByTestId("run-step-bar"));
    expect(bar.getByText("from attempt #1")).toBeTruthy();
    expect(view.queryByRole("button", { name: /done/ })).toBeNull();
    expect(view.queryByText(/superseded/)).toBeNull();
    await flushAsyncWork();
  });

  test("the picker lists attempts newest first and keeps the step on switching", async () => {
    fx.currentSearchParamsString = "step=approve&view=io";
    const view = renderDetailView(PERMISSIONS);
    await waitFor(() => {
      expect(attemptButtons(view, "Latest attempt #2")).toHaveLength(2);
    });
    const [picker] = attemptButtons(view, "Latest attempt #2");
    if (picker) fireEvent.click(picker);
    const entries = within(view.getByRole("menu")).getAllByRole(
      "menuitemradio",
    );
    expect(entries).toHaveLength(2);
    expect(entries[0]?.textContent).toContain("Attempt #2 · Started by you · ");
    expect(entries[0]?.textContent).toContain("Needs you");
    expect(entries[0]?.getAttribute("aria-checked")).toBe("true");
    expect(entries[1]?.textContent).toContain("Attempt #1 · Started by you · ");
    expect(entries[1]?.textContent).toContain("Failed");
    if (entries[1]) fireEvent.click(entries[1]);
    expect(Object.fromEntries(lastHref())).toEqual({
      attempt: "1",
      step: "approve",
      view: "io",
    });
    await flushAsyncWork();
  });

  test("an earlier attempt shows its own outcome and is read-only", async () => {
    fx.currentSearchParamsString = "attempt=1&step=approve";
    const view = renderDetailView(PERMISSIONS);
    await waitFor(() => {
      expect(attemptButtons(view, "Attempt #1")).toHaveLength(2);
    });
    const header = within(view.getByTestId("run-header"));
    expect(header.getByText("Failed")).toBeTruthy();
    expect(header.getByText("ShipFailed")).toBeTruthy();
    expect(header.queryByText("Needs you")).toBeNull();
    expect(header.queryByRole("button", { name: /Re-run/ })).toBeNull();
    expect(view.queryByRole("button", { name: /^Approve/ })).toBeNull();
    expect(view.getByText(/Earlier attempts are read-only/)).toBeTruthy();

    fireEvent.click(view.getByRole("button", { name: "Step actions" }));
    expect(view.queryByText("Re-run from here")).toBeNull();

    fireEvent.click(
      view.getByRole("button", { name: "Go to latest attempt", hidden: true }),
    );
    expect(lastHref().get("attempt")).toBeNull();
    expect(lastHref().get("step")).toBe("approve");
    await flushAsyncWork();
  });

  test("a link to a replaced visit opens its attempt, and later changes stay on it", async () => {
    fx.currentSearchParamsString = `step=approve&visit=${approveVisitId}`;
    const view = renderDetailView(PERMISSIONS);
    await waitFor(() => {
      expect(attemptButtons(view, "Attempt #1")).toHaveLength(2);
    });
    fireEvent.click(view.getByRole("tab", { name: "Input & output" }));
    expect(lastHref().get("attempt")).toBe("1");
    await flushAsyncWork();
  });

  test("a failed earlier attempt offers no steering", async () => {
    fx.currentSearchParamsString = "attempt=1&step=review";
    const view = renderDetailView(PERMISSIONS);
    await waitFor(() => {
      expect(attemptButtons(view, "Attempt #1")).toHaveLength(2);
    });
    await flushAsyncWork();
    expect(
      view.queryByRole("button", { name: "Retry with steering" }),
    ).toBeNull();
    expect(
      view.getAllByRole("button", { name: "Go to latest attempt" }),
    ).toHaveLength(2);
  });

  test("only visits superseded before attempts were recorded get the superseded toggle", async () => {
    const run = rerunFromApprove();
    fx.currentExecution = {
      ...run,
      attemptNumber: 1,
      attempts: run.attempts.slice(1).map((a) => ({ ...a, number: 1 })),
      visits: run.visits.map((visit) => ({
        ...visit,
        attemptNumber: 1,
        supersededInAttempt: null,
        statusBeforeSuperseded: null,
      })),
    };
    const view = renderDetailView(PERMISSIONS);
    await waitFor(() => {
      expect(
        view.getAllByRole("button", {
          name: "Show 2 superseded",
          hidden: true,
        }).length,
      ).toBeGreaterThan(0);
    });
    await flushAsyncWork();
  });

  test("the Output of a replaced run opens the attempt that shows it", async () => {
    const run = rerunFromApprove();
    fx.currentExecution = {
      ...run,
      visits: [
        buildVisit({
          id: reviewVisitId,
          nodeId: "review",
          tasks: [buildVisitTask({ taskId })],
          ...replacedIn(2),
        }),
        buildVisit({
          id: REVIEW_TWO_ID,
          nodeId: "review",
          attemptNumber: 2,
          tasks: [buildVisitTask({ taskId: followUpTaskId })],
        }),
      ],
    };
    fx.threadResponse = () => ({
      visitId: REVIEW_TWO_ID,
      nodeId: "review",
      runs: [
        buildThreadRun({ taskRunId: taskId, createdAt: at(1) }),
        buildThreadRun({
          taskRunId: followUpTaskId,
          previousTaskRunId: taskId,
          createdAt: at(41),
        }),
      ],
    });
    fx.currentSearchParamsString = "step=review";
    const view = renderDetailView(PERMISSIONS);
    await waitFor(() => {
      expect(view.getAllByRole("button", { name: "Output" })).toHaveLength(2);
    });
    const [first] = view.getAllByRole("button", { name: "Output" });
    if (first) fireEvent.click(first);
    expect(Object.fromEntries(lastHref())).toEqual({
      attempt: "1",
      step: "review",
      visit: reviewVisitId,
      view: "io",
    });
    await flushAsyncWork();
  });
});
