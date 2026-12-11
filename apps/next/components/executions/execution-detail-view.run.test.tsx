import { describe, expect, test } from "bun:test";
import {
  buildExecution,
  executionId,
  fx,
  getDefinitionMock,
  getExecutionMock,
  userId,
} from "./execution-detail-view-fixtures";
import {
  act,
  cleanup,
  fireEvent,
  flushAsyncWork,
  renderDetailView,
  replaceMock,
  setUpDetailViewTests,
  waitFor,
  within,
} from "./execution-detail-view-fixtures-dom";

describe("ExecutionDetailView", () => {
  setUpDetailViewTests();

  describe("run details", () => {
    test("?details=run shows the run's overview in the drawer", async () => {
      fx.currentSearchParamsString = "details=run";
      const view = renderDetailView();

      const drawer = await within(document.body).findByRole("dialog");
      await waitFor(() => {
        expect(within(drawer).getByText("Run overview")).toBeTruthy();
      });
      expect(
        within(drawer).getByRole("tab", { name: "Run", selected: true }),
      ).toBeTruthy();
      void view;
      await flushAsyncWork();
    });

    test("the run overview shows the run's output once it has one", async () => {
      fx.currentSearchParamsString = "details=run";
      fx.currentExecution = {
        ...buildExecution(),
        output: { summary: "Fixed the coupon crash" },
      };
      renderDetailView();

      const drawer = await within(document.body).findByRole("dialog");
      await waitFor(() => {
        expect(within(drawer).getByText("Pipeline output")).toBeTruthy();
      });
      expect(within(drawer).getByText(/Fixed the coupon crash/)).toBeTruthy();
      await flushAsyncWork();
    });

    test("the run overview has no output section while the output is null", async () => {
      fx.currentSearchParamsString = "details=run";
      renderDetailView();

      const drawer = await within(document.body).findByRole("dialog");
      await waitFor(() => {
        expect(within(drawer).getByText("Run overview")).toBeTruthy();
      });
      expect(within(drawer).queryByText("Pipeline output")).toBeNull();
      await flushAsyncWork();
    });

    test("the rail lists every visit and selecting one opens it", async () => {
      const view = renderDetailView();

      const rail = within(await view.findByRole("complementary"));
      await waitFor(() => {
        expect(rail.getByText("3 steps, oldest first")).toBeTruthy();
      });
      fireEvent.click(rail.getByRole("button", { name: /Review/ }));
      expect(replaceMock).toHaveBeenLastCalledWith("/?step=review", {
        scroll: false,
      });
      await flushAsyncWork();
    });

    test("the rail's Graph mode is kept in the URL and a node opens its visit", async () => {
      const view = renderDetailView();

      const rail = within(await view.findByRole("complementary"));
      fireEvent.click(await rail.findByRole("radio", { name: "Graph" }));
      expect(replaceMock).toHaveBeenLastCalledWith("/?rail=graph", {
        scroll: false,
      });
      cleanup();

      fx.currentSearchParamsString = "rail=graph";
      const graphView = renderDetailView();
      const graphRail = within(await graphView.findByRole("complementary"));
      expect(
        graphRail.getByRole("radio", { name: "Graph", checked: true }),
      ).toBeTruthy();
      fireEvent.click(
        await graphRail.findByTestId("pipeline-graph-node-review"),
      );
      expect(replaceMock).toHaveBeenLastCalledWith("/?rail=graph&step=review", {
        scroll: false,
      });
      await flushAsyncWork();
    });

    test("the header reads the run's Runs-list row", async () => {
      fx.currentRunRow = {
        type: "pipeline",
        id: executionId,
        href: `runs/${executionId}`,
        title: "Checkout crashes when applying a coupon",
        whatRan: { kind: "pipeline", id: executionId, name: "Quality gate" },
        workItem: null,
        status: "done",
        statusLine: "done",
        outcome: null,
        openNodeIds: [],
        waitingOnYou: false,
        waitingOn: [],
        startedBy: { kind: "user", userId, username: "tester" },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      const view = renderDetailView();

      await waitFor(() => {
        expect(view.getByTestId("run-header-caption").textContent).toContain(
          "3 steps so far · started by you",
        );
      });
      expect(
        view.getByRole("link", { name: /^← Runs/ }).getAttribute("href"),
      ).toBe("/tester/demo/runs");
      await flushAsyncWork();
    });
  });

  describe("polling", () => {
    const withManualTimers = async (
      body: (
        tick: () => Promise<void>,
        hasTick: () => boolean,
      ) => Promise<void>,
    ) => {
      const originalSetTimeout = globalThis.setTimeout;
      const originalClearTimeout = globalThis.clearTimeout;
      const scheduled: Array<() => void | Promise<void>> = [];
      globalThis.setTimeout = ((callback: TimerHandler) => {
        if (typeof callback === "function") {
          scheduled.push(callback as () => void | Promise<void>);
        }
        return scheduled.length as unknown as ReturnType<typeof setTimeout>;
      }) as unknown as typeof globalThis.setTimeout;
      globalThis.clearTimeout = () => undefined;
      const tick = async () => {
        const pending = scheduled.splice(0, scheduled.length);
        expect(pending.length).toBeGreaterThan(0);
        await act(async () => {
          for (const callback of pending) {
            await callback();
          }
        });
        await flushAsyncWork();
      };
      try {
        await body(tick, () => scheduled.length > 0);
      } finally {
        globalThis.setTimeout = originalSetTimeout;
        globalThis.clearTimeout = originalClearTimeout;
      }
    };

    test("polls while the run is live and stops once it and every visit task are terminal", async () => {
      fx.currentExecution = buildExecution("running");

      await withManualTimers(async (tick, hasTick) => {
        renderDetailView();
        await flushAsyncWork();
        expect(getExecutionMock).toHaveBeenCalledTimes(1);
        expect(getDefinitionMock).toHaveBeenCalledTimes(1);

        await tick();
        expect(getExecutionMock).toHaveBeenCalledTimes(2);
        expect(hasTick()).toBe(true);

        fx.currentExecution = buildExecution("succeeded");
        await tick();
        expect(getExecutionMock).toHaveBeenCalledTimes(3);
        expect(hasTick()).toBe(false);
        expect(getDefinitionMock).toHaveBeenCalledTimes(1);
      });
    });

    test("keeps polling when the run reports terminal before a visit's task does", async () => {
      fx.currentExecution = buildExecution("running");

      await withManualTimers(async (tick, hasTick) => {
        renderDetailView();
        await flushAsyncWork();

        fx.currentExecution = buildExecution("succeeded", {
          reviewTaskStatus: "running",
        });
        await tick();
        expect(getExecutionMock).toHaveBeenCalledTimes(2);
        expect(hasTick()).toBe(true);

        fx.currentExecution = buildExecution("succeeded");
        await tick();
        expect(getExecutionMock).toHaveBeenCalledTimes(3);
        expect(hasTick()).toBe(false);
      });
    });
  });
});
