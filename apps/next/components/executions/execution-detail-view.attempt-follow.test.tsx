import { beforeEach, describe, expect, test } from "bun:test";
import {
  parseUuidV7,
  type PipelineExecutionContract,
} from "@scarn/api/frontend-contracts";
import { buildRun } from "@/components/runs/runs-list-fixtures";
import {
  executionId,
  fx,
  getExecutionMock,
  reviewVisitId,
  userId,
} from "./execution-detail-view-fixtures";
import {
  WRITER,
  fireEvent,
  flushAsyncWork,
  renderDetailView,
  rerenderDetailView,
  setUpDetailViewTests,
  waitFor,
  within,
} from "./execution-detail-view-fixtures-dom";
import {
  buildRunAttempt,
  buildRunExecution,
  buildVisit,
} from "./execution-detail-view.test-helpers";

const REVIEW_TWO_ID = "019e9a92-b432-73e8-9341-3519156fa752";
const REVIEW_THREE_ID = "019e9a92-b432-73e8-9341-3519156fa753";
const at = (second: number) =>
  `2026-06-05T12:00:${String(second).padStart(2, "0")}.000Z`;

const settledOnce = buildRunExecution({
  id: executionId,
  status: "succeeded",
  runStatus: "succeeded",
  updatedAt: at(10),
  attempts: [buildRunAttempt({ number: 1, startedAt: at(0) })],
  visits: [buildVisit({ id: reviewVisitId, nodeId: "review" })],
});

const secondAttempt = (
  status: "active" | "succeeded",
): PipelineExecutionContract => ({
  ...settledOnce,
  runStatus: status,
  status: status === "active" ? "running" : status,
  updatedAt: at(30),
  attemptNumber: 2,
  attempts: [
    buildRunAttempt({ number: 1, startedAt: at(0), completedAt: at(10) }),
    buildRunAttempt({ number: 2, startedAt: at(20), status }),
  ],
  visits: [
    buildVisit({
      id: reviewVisitId,
      nodeId: "review",
      status: "superseded",
      supersededInAttempt: 2,
      statusBeforeSuperseded: "succeeded",
    }),
    buildVisit({
      id: REVIEW_TWO_ID,
      nodeId: "review",
      attemptNumber: 2,
      status,
    }),
  ],
});

const rowAt = (
  second: number,
  status: "running" | "done",
): ReturnType<typeof buildRun> =>
  buildRun({
    id: parseUuidV7(executionId),
    status,
    updatedAt: at(second),
  });

const pickers = (view: ReturnType<typeof renderDetailView>, text: string) =>
  view.getAllByRole("button", { name: new RegExp(`^${text}\\b`) });

describe("ExecutionDetailView when someone else starts an attempt", () => {
  setUpDetailViewTests();

  beforeEach(() => {
    fx.currentSearchParamsString = "step=review";
    fx.currentExecution = settledOnce;
    fx.currentRunRow = rowAt(10, "done");
  });

  const renderSettled = async () => {
    const view = renderDetailView(WRITER);
    await waitFor(() => {
      expect(pickers(view, "Latest attempt #1")).toHaveLength(2);
    });
    await flushAsyncWork();
    expect(getExecutionMock).toHaveBeenCalledTimes(1);
    return view;
  };

  for (const status of ["active", "succeeded"] as const) {
    test(`a settled run loads the new attempt once its row is newer (${status})`, async () => {
      const view = await renderSettled();
      fx.currentExecution = secondAttempt(status);
      fx.currentRunRow = rowAt(30, status === "active" ? "running" : "done");
      rerenderDetailView(view, WRITER);
      await waitFor(() => {
        expect(pickers(view, "Latest attempt #2")).toHaveLength(2);
      });
      await flushAsyncWork();
      expect(getExecutionMock).toHaveBeenCalledTimes(2);
    });
  }

  test("until it lands the loaded attempt keeps its own status, and one row asks once", async () => {
    const view = await renderSettled();
    fx.currentRunRow = rowAt(30, "running");
    rerenderDetailView(view, WRITER);
    await flushAsyncWork();
    rerenderDetailView(view, WRITER);
    await flushAsyncWork();
    expect(getExecutionMock).toHaveBeenCalledTimes(2);
    const header = within(view.getByTestId("run-header"));
    expect(header.getByText("Done")).toBeTruthy();
    expect(header.queryByText("Running")).toBeNull();
    const [picker] = pickers(view, "Latest attempt #1");
    if (picker) fireEvent.click(picker);
    expect(view.getByRole("menuitemradio").textContent).toContain("Done");
    await flushAsyncWork();
  });

  test("the next row asks again when a reload left the run behind", async () => {
    const view = await renderSettled();
    for (const expected of [2, 3]) {
      fx.currentRunRow = rowAt(30, "running");
      rerenderDetailView(view, WRITER);
      await flushAsyncWork();
      expect(getExecutionMock).toHaveBeenCalledTimes(expected);
    }
  });

  test("a row that lags behind the run asks for nothing", async () => {
    const view = await renderSettled();
    fx.currentRunRow = rowAt(5, "running");
    rerenderDetailView(view, WRITER);
    await flushAsyncWork();
    expect(getExecutionMock).toHaveBeenCalledTimes(1);
    expect(
      within(view.getByTestId("run-header")).queryByText("Running"),
    ).toBeNull();
  });
});

describe("ExecutionDetailView attempt names", () => {
  setUpDetailViewTests();

  const run = secondAttempt("succeeded");
  const threeAttempts = (
    secondStarter: string | null,
  ): PipelineExecutionContract => ({
    ...run,
    attemptNumber: 3,
    attempts: [
      ...run.attempts.slice(0, 1),
      buildRunAttempt({
        number: 2,
        startedAt: at(20),
        startedByUserId: secondStarter ? parseUuidV7(secondStarter) : null,
      }),
      buildRunAttempt({ number: 3, startedAt: at(40) }),
    ],
    visits: [
      ...run.visits.slice(0, 1),
      buildVisit({
        id: REVIEW_TWO_ID,
        nodeId: "review",
        attemptNumber: 2,
        status: "superseded",
        supersededInAttempt: 3,
        statusBeforeSuperseded: "succeeded",
      }),
      buildVisit({ id: REVIEW_THREE_ID, nodeId: "review", attemptNumber: 3 }),
    ],
  });

  const captionOf = async (search: string) => {
    fx.currentSearchParamsString = search;
    const view = renderDetailView(WRITER);
    const caption = await waitFor(() => view.getByTestId("run-header-caption"));
    await flushAsyncWork();
    return caption.textContent;
  };

  beforeEach(() => {
    fx.currentRunRow = rowAt(50, "done");
  });

  test("an earlier attempt's header names who started that attempt", async () => {
    fx.currentExecution = threeAttempts(userId);
    expect(await captionOf("attempt=2&step=review")).toContain(
      "started by you",
    );
  });

  test("a starter who can't be named reads as the picker has it", async () => {
    fx.currentExecution = threeAttempts(REVIEW_THREE_ID);
    expect(await captionOf("attempt=2&step=review")).toContain(
      "started by someone",
    );
  });

  test("attempt 1 and the latest name who started the run", async () => {
    fx.currentExecution = threeAttempts(userId);
    expect(await captionOf("attempt=1&step=review")).toContain(
      "started by alice",
    );
  });

  test("the latest attempt names who started the run", async () => {
    fx.currentExecution = threeAttempts(userId);
    expect(await captionOf("step=review")).toContain("started by alice");
  });

  test("the two pickers have names of their own, and the menu takes its button's", async () => {
    fx.currentExecution = run;
    fx.currentSearchParamsString = "step=review";
    const view = renderDetailView(WRITER);
    await waitFor(() => {
      expect(pickers(view, "Latest attempt #2")).toHaveLength(2);
    });
    const names = pickers(view, "Latest attempt #2").map((button) =>
      button.getAttribute("aria-label"),
    );
    expect(names).toEqual([
      "Latest attempt #2, run header",
      "Latest attempt #2, step bar",
    ]);
    fireEvent.click(
      view.getByRole("button", { name: "Latest attempt #2, step bar" }),
    );
    expect(
      view.getByRole("menu", { name: "Latest attempt #2, step bar" }),
    ).toBeTruthy();
    await flushAsyncWork();
  });
});
