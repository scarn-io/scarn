import { describe, expect, test } from "bun:test";
import {
  buildExecution,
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
  within,
} from "./execution-detail-view-fixtures-dom";

describe("ExecutionDetailView", () => {
  setUpDetailViewTests();

  describe("Details drawer", () => {
    test("the Details button writes ?details=<visitId> and the drawer shows the visit", async () => {
      fx.currentSearchParamsString = "step=review";

      const view = renderDetailView();

      await waitFor(() => {
        expect(view.getByRole("button", { name: "Details" })).toBeTruthy();
      });
      expect(view.queryByRole("dialog")).toBeNull();
      fireEvent.click(view.getByRole("button", { name: "Details" }));
      expect(replaceMock).toHaveBeenLastCalledWith(
        `/?step=review&details=${reviewVisitId}`,
        { scroll: false },
      );

      fx.currentSearchParamsString = `step=review&details=${reviewVisitId}`;
      rerenderDetailView(view);
      await waitFor(() => {
        expect(view.getByRole("dialog")).toBeTruthy();
      });
      const drawer = within(view.getByRole("dialog"));
      expect(drawer.getByRole("heading", { name: "Result" })).toBeTruthy();
      expect(drawer.getByText(/"ok": true/)).toBeTruthy();

      fireEvent.click(view.getByRole("button", { name: "Close details" }));
      expect(replaceMock).toHaveBeenLastCalledWith("/?step=review", {
        scroll: false,
      });
      await flushAsyncWork();
    });

    test("shows the visit's Tasks and work branch", async () => {
      fx.currentExecution = buildExecution("succeeded", {
        workBranch: "scarn/review-abc123",
      });
      fx.currentSearchParamsString = `step=review&details=${reviewVisitId}`;

      const view = renderDetailView();

      await waitFor(() => {
        expect(view.getByRole("dialog")).toBeTruthy();
      });
      const drawer = within(view.getByRole("dialog"));
      expect(drawer.getByText("scarn/review-abc123")).toBeTruthy();
      expect(drawer.getByText("Attempt 1")).toBeTruthy();
      expect(drawer.getByText("Done")).toBeTruthy();
      await flushAsyncWork();
    });

    test("a routing record that took no route says the path ended", async () => {
      const execution = buildExecution();
      fx.currentExecution = {
        ...execution,
        visits: execution.visits.map((visit) =>
          visit.id === reviewVisitId
            ? { ...visit, routing: { checked: [], taken: [], notes: [] } }
            : visit,
        ),
      };
      fx.currentSearchParamsString = `step=review&details=${reviewVisitId}`;

      const view = renderDetailView();

      await waitFor(() => {
        expect(view.getByRole("dialog")).toBeTruthy();
      });
      const drawer = within(view.getByRole("dialog"));
      expect(drawer.getByText("No route matched, path ended")).toBeTruthy();
      await flushAsyncWork();
    });

    test("a routing record that took a route doesn't say the path ended", async () => {
      const execution = buildExecution();
      fx.currentExecution = {
        ...execution,
        visits: execution.visits.map((visit) =>
          visit.id === reviewVisitId
            ? {
                ...visit,
                routing: {
                  checked: [],
                  taken: [{ kind: "route", index: 0 }],
                  notes: [],
                },
              }
            : visit,
        ),
      };
      fx.currentSearchParamsString = `step=review&details=${reviewVisitId}`;

      const view = renderDetailView();

      await waitFor(() => {
        expect(view.getByRole("dialog")).toBeTruthy();
      });
      const drawer = within(view.getByRole("dialog"));
      expect(drawer.getByRole("heading", { name: "Routing" })).toBeTruthy();
      expect(drawer.queryByText("No route matched, path ended")).toBeNull();
      await flushAsyncWork();
    });

    test("summarises the visit's logs and Open logs switches to Logs on that run", async () => {
      fx.currentSearchParamsString = `step=review&details=${reviewVisitId}`;
      fx.logLines = [
        {
          seq: 1,
          stream: "worker",
          ts: "2026-06-05T12:00:06.000Z",
          content: "starting",
          level: "info",
        },
        {
          seq: 2,
          stream: "worker",
          ts: "2026-06-05T12:00:07.000Z",
          content: "slow disk",
          level: "warn",
        },
      ];

      const view = renderDetailView();

      await waitFor(() => {
        expect(view.getByText(/2 lines/)).toBeTruthy();
      });
      expect(view.getByText(/1 warning/)).toBeTruthy();
      fireEvent.click(
        within(view.getByRole("dialog")).getByRole("button", {
          name: "Open logs",
        }),
      );
      expect(replaceMock).toHaveBeenLastCalledWith(
        "/?step=review&view=logs&run=1",
        { scroll: false },
      );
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

    test("the toggle writes ?view=logs, and Logs shows the latest run's lines", async () => {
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
        view.getByRole("combobox", { name: "Logs run" }).textContent,
      ).toContain("Run 1");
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
        expect(view.getByRole("combobox", { name: "Logs run" })).toBeTruthy();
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
