import { describe, expect, test } from "bun:test";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import {
  buildExecution,
  buildThreadRun,
  conversationId,
  executionId,
  followUpTaskId,
  fx,
  getDefinitionMock,
  getLogsMock,
  getThreadMock,
  listVersionsMock,
  reviewVisitId,
  taskId,
} from "./execution-detail-view-fixtures";
import {
  WRITER,
  conversationLines,
  fireEvent,
  flushAsyncWork,
  renderDetailView,
  replaceMock,
  setUpDetailViewTests,
  waitFor,
  within,
} from "./execution-detail-view-fixtures-dom";
import {
  buildRunExecution,
  buildVisit,
  buildVisitTask,
} from "./execution-detail-view.test-helpers";

describe("ExecutionDetailView", () => {
  setUpDetailViewTests();

  test("loads the pinned version from the definition without listing versions", async () => {
    fx.currentSearchParamsString = "details=run";
    const view = renderDetailView();

    await waitFor(() => {
      expect(view.getByTestId("pipeline-graph-node-review")).toBeTruthy();
    });
    expect(getDefinitionMock).toHaveBeenCalledTimes(1);
    expect(listVersionsMock).not.toHaveBeenCalled();
    await flushAsyncWork();
  });

  test("a selected step renders its visit's thread", async () => {
    fx.currentSearchParamsString = "step=review";
    fx.currentExecution = buildRunExecution({
      id: executionId,
      visits: [
        buildVisit({
          id: reviewVisitId,
          nodeId: "review",
          tasks: [
            buildVisitTask({ taskId }),
            buildVisitTask({ taskId: followUpTaskId }),
          ],
          conversationId: parseUuidV7(conversationId),
        }),
      ],
    });
    fx.threadResponse = () => ({
      visitId: reviewVisitId,
      nodeId: "review",
      runs: [
        buildThreadRun(),
        buildThreadRun({
          taskRunId: followUpTaskId,
          previousTaskRunId: taskId,
          createdAt: "2026-06-05T12:01:00.000Z",
        }),
      ],
    });
    fx.extraConversationMessages = [
      {
        id: "019e9a92-b432-73e8-9341-3519156fa720",
        authorKind: "person",
        kind: "steer",
        quoteText: "the v1 client is deprecated",
        authorName: "ada",
        taskRunId: null,
        body: "Use the v2 API",
        createdAt: "2026-06-05T12:01:01.000Z",
      },
    ];
    fx.logLines = conversationLines([
      { kind: "message", id: "m2", role: "assistant", createdMs: 2 },
      {
        kind: "text",
        messageId: "m2",
        partId: "p2",
        role: "assistant",
        text: "Switched to the **v2** client.",
      },
    ]);

    const view = renderDetailView();

    await waitFor(() => {
      expect(view.getByText(/Switched to the/)).toBeTruthy();
    });
    expect(getThreadMock).toHaveBeenCalledWith(reviewVisitId);
    expect(getLogsMock.mock.calls.map(([id]) => id)).toEqual([followUpTaskId]);
    expect(view.getByText("v2").tagName).toBe("STRONG");
    expect(view.getByText("Use the v2 API")).toBeTruthy();
    expect(view.getByText("the v1 client is deprecated")).toBeTruthy();
    expect(view.getAllByText(/Started by pipeline/).length).toBeGreaterThan(0);
    expect(view.getAllByText(/Retried with steering/).length).toBeGreaterThan(
      0,
    );
    expect(view.queryByText("Attempts")).toBeNull();
    expect(view.queryByText(/Expand all runs/)).toBeNull();
    await flushAsyncWork();
  });

  test("an earlier run's work reads its logs only once shown", async () => {
    fx.currentSearchParamsString = "step=review";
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

    const view = renderDetailView();

    await waitFor(() => {
      expect(getLogsMock).toHaveBeenCalledWith(followUpTaskId);
    });
    expect(getLogsMock).not.toHaveBeenCalledWith(taskId);
    fireEvent.click(view.getByRole("button", { name: /· Show$/ }));

    await waitFor(() => {
      expect(getLogsMock).toHaveBeenCalledWith(taskId);
    });
    await flushAsyncWork();
  });

  test("a step's result shows as a findings card that opens Input & output", async () => {
    fx.currentSearchParamsString = "step=review";

    const view = renderDetailView();

    await waitFor(() => {
      expect(view.getByText("Findings")).toBeTruthy();
    });
    fireEvent.click(view.getByRole("button", { name: "Open in details" }));

    expect(replaceMock).toHaveBeenLastCalledWith("/?step=review&view=io", {
      scroll: false,
    });
    await flushAsyncWork();
  });

  describe("tabs", () => {
    test("an agent step opens on Conversation, and each tab writes ?view=", async () => {
      fx.currentSearchParamsString = "step=review";

      const view = renderDetailView();

      const tabs = await view.findByRole("tablist", { name: "Step view" });
      await waitFor(() => {
        expect(
          within(tabs)
            .getAllByRole("tab")
            .map((tab) => tab.textContent),
        ).toEqual(["Conversation", "Logs", "Input & output", "Artifacts (0)"]);
      });
      expect(
        within(tabs).getByRole("tab", { name: "Conversation" }).ariaSelected,
      ).toBe("true");

      fireEvent.click(
        within(tabs).getByRole("tab", { name: "Input & output" }),
      );
      expect(replaceMock).toHaveBeenLastCalledWith("/?step=review&view=io", {
        scroll: false,
      });
      fireEvent.click(within(tabs).getByRole("tab", { name: "Artifacts (0)" }));
      expect(replaceMock).toHaveBeenLastCalledWith(
        "/?step=review&view=artifacts",
        { scroll: false },
      );
      await flushAsyncWork();
    });

    test("leaving a tab for Conversation clears ?view=", async () => {
      fx.currentSearchParamsString = "step=review&view=io";

      const view = renderDetailView();

      fireEvent.click(await view.findByRole("tab", { name: "Conversation" }));
      expect(replaceMock).toHaveBeenLastCalledWith("/?step=review", {
        scroll: false,
      });
      await flushAsyncWork();
    });

    test("an old ?focus=artifacts link opens the Artifacts tab", async () => {
      fx.currentSearchParamsString = "step=review&focus=artifacts";

      const view = renderDetailView();

      await waitFor(() => {
        expect(view.getByText("No artifacts")).toBeTruthy();
      });
      expect(
        view.getByRole("tab", { name: /^Artifacts/, selected: true }),
      ).toBeTruthy();
      expect(view.queryByRole("dialog")).toBeNull();
      await flushAsyncWork();
    });

    test("an old ?details=<visitId> link opens Input & output, not the drawer", async () => {
      fx.currentSearchParamsString = `step=review&details=${reviewVisitId}`;

      const view = renderDetailView();

      await waitFor(() => {
        expect(view.getByRole("heading", { name: "Result" })).toBeTruthy();
      });
      expect(
        view.getByRole("tab", { name: "Input & output", selected: true }),
      ).toBeTruthy();
      expect(view.queryByRole("dialog")).toBeNull();
      await flushAsyncWork();
    });

    test("an old ?details=<visitId> link without ?step= opens that visit's step", async () => {
      fx.currentSearchParamsString = `details=${reviewVisitId}`;

      const view = renderDetailView();

      await waitFor(() => {
        expect(
          view.getByRole("heading", { level: 2, name: "Review" }),
        ).toBeTruthy();
      });
      expect(
        view.getByRole("tab", { name: "Input & output", selected: true }),
      ).toBeTruthy();
      await flushAsyncWork();
    });

    test("a ?visit= without ?step= opens that visit's step", async () => {
      fx.currentSearchParamsString = `visit=${reviewVisitId}`;

      const view = renderDetailView();

      await waitFor(() => {
        expect(
          view.getByRole("heading", { level: 2, name: "Review" }),
        ).toBeTruthy();
      });
      await flushAsyncWork();
    });

    test("a wait node opens on its panel, with Input & output beside it", async () => {
      fx.currentSearchParamsString = "step=approve";

      const view = renderDetailView();

      const tabs = await view.findByRole("tablist", { name: "Step view" });
      expect(
        within(tabs)
          .getAllByRole("tab")
          .map((tab) => tab.textContent),
      ).toEqual(["Overview", "Input & output"]);
      await flushAsyncWork();
    });
  });

  test("a wait node reads no thread", async () => {
    fx.currentSearchParamsString = "step=approve";

    const view = renderDetailView();

    await waitFor(() => {
      expect(view.getByText("Approve")).toBeTruthy();
    });
    expect(getThreadMock).not.toHaveBeenCalled();
    await flushAsyncWork();
  });

  test("selecting a step in the nav writes ?step=", async () => {
    const view = renderDetailView();

    await waitFor(() => {
      expect(view.getByRole("button", { name: /Review/ })).toBeTruthy();
    });
    fireEvent.click(view.getByRole("button", { name: /Review/ }));

    expect(replaceMock).toHaveBeenLastCalledWith("/?step=review", {
      scroll: false,
    });
    await flushAsyncWork();
  });

  test("clicking a graph node in the run's details writes that node's ?step=", async () => {
    fx.currentSearchParamsString = "details=run";
    const view = renderDetailView();

    fireEvent.click(await view.findByTestId("pipeline-graph-node-approve"));

    expect(replaceMock).toHaveBeenLastCalledWith("/?step=approve", {
      scroll: false,
    });
    await flushAsyncWork();
  });

  describe("landing", () => {
    test("with no ?step lands on what's waiting, not on the overview", async () => {
      fx.currentExecution = buildExecution("waiting");
      const view = renderDetailView(WRITER);

      await waitFor(() => {
        expect(
          view.getByRole("heading", { level: 2, name: "approve" }),
        ).toBeTruthy();
      });
      expect(view.getByRole("button", { name: /^Approve/ })).toBeTruthy();
      expect(view.queryByText("Run overview")).toBeNull();
      await flushAsyncWork();
    });

    test("a finished run lands on its end", async () => {
      const view = renderDetailView();

      await waitFor(() => {
        expect(
          view.getByRole("heading", { level: 2, name: "done" }),
        ).toBeTruthy();
      });
      await flushAsyncWork();
    });

    test("a running run lands on the running step", async () => {
      fx.currentExecution = buildExecution("running");
      const view = renderDetailView();

      await waitFor(() => {
        expect(
          view.getByRole("heading", { level: 2, name: "Review" }),
        ).toBeTruthy();
      });
      await flushAsyncWork();
    });

    test("?step= still wins over the landing visit", async () => {
      fx.currentExecution = buildExecution("waiting");
      fx.currentSearchParamsString = "step=review";
      const view = renderDetailView();

      await waitFor(() => {
        expect(
          view.getByRole("heading", { level: 2, name: "Review" }),
        ).toBeTruthy();
      });
      await flushAsyncWork();
    });

    test("a step-page change on the landed visit pins it into the URL", async () => {
      fx.currentExecution = buildExecution("running");
      const view = renderDetailView();

      fireEvent.click(await view.findByRole("tab", { name: "Logs" }));
      expect(replaceMock).toHaveBeenLastCalledWith("/?step=review&view=logs", {
        scroll: false,
      });
      await flushAsyncWork();
    });
  });
});
