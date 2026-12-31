import { beforeEach, describe, expect, test } from "bun:test";
import type { PipelineExecutionContract } from "@scarn/api/frontend-contracts";
import {
  buildExecution,
  followUpTaskId,
  fx,
  getExecutionMock,
  reviewVisitId,
} from "./execution-detail-view-fixtures";
import {
  WRITER,
  fireEvent,
  flushAsyncWork,
  openFullRerun,
  openStepRerun,
  renderDetailView,
  replaceMock,
  rerenderDetailView,
  setUpDetailViewTests,
  startAttempt,
  waitFor,
  within,
} from "./execution-detail-view-fixtures-dom";
import {
  buildRunAttempt,
  buildVisit,
  buildVisitTask,
} from "./execution-detail-view.test-helpers";

const REVIEW_TWO_ID = "019e9a92-b432-73e8-9341-3519156fa752";

const settledRun = (): PipelineExecutionContract => ({
  ...buildExecution(),
  attempts: [buildRunAttempt({ number: 1 })],
});

/** Attempt 2, re-run from `review`: running, or settled there. */
const secondAttempt = (
  status: "running" | "succeeded",
): PipelineExecutionContract => {
  const run = settledRun();
  const runStatus = status === "running" ? "active" : status;
  return {
    ...run,
    status,
    runStatus,
    attemptNumber: 2,
    attempts: [
      ...run.attempts,
      buildRunAttempt({
        number: 2,
        status: runStatus,
        startedAt: "2026-06-05T12:01:00.000Z",
      }),
    ],
    visits: [
      ...run.visits.map((visit) => ({
        ...visit,
        status: "superseded" as const,
        supersededInAttempt: 2,
        statusBeforeSuperseded: "succeeded" as const,
      })),
      buildVisit({
        id: REVIEW_TWO_ID,
        nodeId: "review",
        attemptNumber: 2,
        status: runStatus,
        tasks: [buildVisitTask({ taskId: followUpTaskId, status })],
        createdAt: "2026-06-05T12:01:00.000Z",
      }),
    ],
  };
};

const lastSearch = () => {
  const calls = replaceMock.mock.calls as unknown as [string][];
  return calls.at(-1)?.[0].split("?")[1] ?? null;
};

describe("ExecutionDetailView re-run", () => {
  setUpDetailViewTests();

  beforeEach(() => {
    fx.currentExecution = settledRun();
  });

  test.each([
    ["names the re-run visit", `step=review&visit=${reviewVisitId}`],
    ["names the latest attempt", "attempt=1&step=review"],
  ])("a viewer whose URL %s follows the new attempt", async (_, search) => {
    fx.currentSearchParamsString = search;
    fx.rerunResponse = () => {
      fx.currentExecution = secondAttempt("running");
      return { data: fx.currentExecution, error: null };
    };
    const view = renderDetailView(WRITER);

    await openStepRerun(view);
    startAttempt(view, 2);
    await waitFor(() => {
      expect(lastSearch()).toBe("step=review");
    });
    expect(fx.rerunVisitIds).toEqual([reviewVisitId]);

    fx.currentSearchParamsString = "step=review";
    rerenderDetailView(view, WRITER);
    expect(view.queryByRole("dialog")).toBeNull();
    expect(
      view.getAllByRole("button", { name: /^Latest attempt #2, / }),
    ).toHaveLength(2);
    expect(view.queryByText(/Earlier attempts are read-only/)).toBeNull();
    expect(replaceMock).toHaveBeenCalledTimes(1);
    await flushAsyncWork();
  });

  test("re-running all steps from a later step moves to where the new attempt is", async () => {
    fx.currentSearchParamsString = "step=approve";
    fx.rerunResponse = () => {
      fx.currentExecution = secondAttempt("running");
      return { data: fx.currentExecution, error: null };
    };
    const view = renderDetailView(WRITER);

    await openFullRerun(view);
    startAttempt(view, 2);
    await waitFor(() => {
      expect(lastSearch()).toBe("step=review");
    });
    await flushAsyncWork();
  });

  test("a refused re-run says why in the dialog, which stays open, and not in the banner", async () => {
    const reason = "The project has too many active runs";
    fx.rerunResponse = () => ({
      data: null,
      error: { value: { status: 409, detail: reason } },
    });
    const view = renderDetailView(WRITER);

    await openFullRerun(view);
    startAttempt(view, 2);
    const dialog = view.getByRole("dialog");
    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toBe(reason);
    });
    await waitFor(() => {
      expect(getExecutionMock).toHaveBeenCalledTimes(3);
    });
    await flushAsyncWork();

    expect(view.getByRole("dialog")).toBe(dialog);
    expect(view.getAllByText(reason)).toHaveLength(1);
    expect(
      within(dialog)
        .getByRole("button", { name: "Start attempt #2" })
        .hasAttribute("disabled"),
    ).toBe(false);
    expect(replaceMock).not.toHaveBeenCalled();
  });

  test("an earlier attempt of a settled run can't open the dialog; the latest can", async () => {
    fx.currentExecution = secondAttempt("succeeded");
    fx.currentSearchParamsString = "attempt=1&step=review";
    const view = renderDetailView(WRITER);

    fireEvent.click(
      await waitFor(() => view.getByRole("button", { name: "Step actions" })),
    );
    expect(
      view.getByRole("menuitem", { name: "Copy link to this step" }),
    ).toBeTruthy();
    expect(
      view.queryByRole("menuitem", { name: /^Re-run/, hidden: true }),
    ).toBeNull();
    expect(
      view.queryByRole("button", { name: /^Re-run/, hidden: true }),
    ).toBeNull();
    view.unmount();

    fx.currentSearchParamsString = "step=review";
    const latest = renderDetailView(WRITER);
    await openStepRerun(latest);
    startAttempt(latest, 3);
    await waitFor(() => {
      expect(fx.rerunVisitIds).toEqual([REVIEW_TWO_ID]);
    });
    await flushAsyncWork();
  });
});
