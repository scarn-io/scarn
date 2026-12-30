import { describe, expect, test } from "bun:test";
import {
  buildThreadRun,
  followUpTaskId,
  fx,
  getLogsMock,
  reviewVisitId,
  taskId,
} from "./execution-detail-view-fixtures";
import {
  WRITER,
  fireEvent,
  flushAsyncWork,
  renderDetailView,
  replaceMock,
  rerenderDetailView,
  setUpDetailViewTests,
  waitFor,
} from "./execution-detail-view-fixtures-dom";

describe("ExecutionDetailView", () => {
  setUpDetailViewTests();

  describe("Details drawer", () => {
    test("on a step, the Details button writes ?details=run and the drawer shows the run", async () => {
      fx.currentSearchParamsString = "step=review";

      const view = renderDetailView();

      await waitFor(() => {
        expect(view.getByRole("button", { name: "Details" })).toBeTruthy();
      });
      expect(view.queryByRole("dialog")).toBeNull();
      fireEvent.click(view.getByRole("button", { name: "Details" }));
      expect(replaceMock).toHaveBeenLastCalledWith(
        "/?step=review&details=run",
        { scroll: false },
      );

      fx.currentSearchParamsString = "step=review&details=run";
      rerenderDetailView(view);
      await waitFor(() => {
        expect(view.getByRole("dialog", { name: "Run details" })).toBeTruthy();
      });

      fireEvent.click(view.getByRole("button", { name: "Close details" }));
      expect(replaceMock).toHaveBeenLastCalledWith("/?step=review", {
        scroll: false,
      });
      await flushAsyncWork();
    });
  });

  describe("Logs view", () => {
    const workerLines = [
      {
        seq: 1,
        stream: "worker",
        ts: "2026-06-05T12:00:06.000Z",
        content: "worker says hi",
        level: "info",
      },
      {
        seq: 2,
        stream: "ai-server",
        ts: "2026-06-05T12:00:07.000Z",
        content: "ai server says hi",
        level: "warn",
      },
    ];

    test("the Logs tab writes ?view=logs, and Logs shows the latest run's lines", async () => {
      fx.currentSearchParamsString = "step=review";
      fx.logLines = workerLines;

      const view = renderDetailView();

      await waitFor(() => {
        expect(view.getByText(/No conversation captured/)).toBeTruthy();
      });
      fireEvent.click(view.getByRole("tab", { name: "Logs" }));
      expect(replaceMock).toHaveBeenLastCalledWith("/?step=review&view=logs", {
        scroll: false,
      });

      fx.currentSearchParamsString = "step=review&view=logs";
      rerenderDetailView(view);
      await waitFor(() => {
        expect(view.getByText("worker says hi")).toBeTruthy();
      });
      expect(view.getByText("ai server says hi")).toBeTruthy();
      expect(view.getByText(/2 lines · 1 warning/)).toBeTruthy();
      await flushAsyncWork();
    });

    test("?run= picks the run, ?filter= the stream, and the filter writes ?filter=", async () => {
      fx.currentSearchParamsString =
        "step=review&view=logs&run=1&filter=worker";
      fx.threadResponse = () => ({
        visitId: reviewVisitId,
        nodeId: "review",
        runs: [
          buildThreadRun(),
          buildThreadRun({
            taskRunId: followUpTaskId,
            previousTaskRunId: taskId,
          }),
        ],
      });
      fx.logLines = workerLines;

      const view = renderDetailView();

      await waitFor(() => {
        expect(view.getByText("worker says hi")).toBeTruthy();
      });
      expect(view.queryByText("ai server says hi")).toBeNull();
      expect(getLogsMock.mock.calls.map(([id]) => id)).toEqual([taskId]);
      expect(
        view.getByRole("combobox", { name: "Step run" }).textContent,
      ).toBe("run 1 of 2");
      expect(view.queryByRole("combobox", { name: "Logs run" })).toBeNull();
      fireEvent.click(view.getByRole("button", { name: "AI server" }));
      expect(replaceMock).toHaveBeenLastCalledWith(
        "/?step=review&view=logs&run=1&filter=ai-server",
        { scroll: false },
      );
      await flushAsyncWork();
    });

    test("hides the message box", async () => {
      fx.currentSearchParamsString = "step=review";

      const view = renderDetailView(WRITER);

      await waitFor(() => {
        expect(
          view.getByRole("button", { name: "Retry with steering" }),
        ).toBeTruthy();
      });
      fx.currentSearchParamsString = "step=review&view=logs";
      rerenderDetailView(view, WRITER);
      await waitFor(() => {
        expect(view.getByRole("group", { name: "Streams" })).toBeTruthy();
      });
      expect(
        view.queryByRole("button", { name: "Retry with steering" }),
      ).toBeNull();
      expect(
        view.queryByRole("button", { name: "Ask a question about this" }),
      ).toBeNull();
      await flushAsyncWork();
    });
  });
});
