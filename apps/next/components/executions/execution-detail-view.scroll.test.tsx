import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  buildThreadRun,
  executionId,
  followUpTaskId,
  fx,
  reviewVisitId,
  taskId,
} from "./execution-detail-view-fixtures";
import {
  act,
  fireEvent,
  flushAsyncWork,
  renderDetailView,
  replaceMock,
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

type ObserverCallback = (entries: Partial<IntersectionObserverEntry>[]) => void;

/** The IntersectionObservers the page made, newest last. */
const observers: { callback: ObserverCallback; targets: Element[] }[] = [];

class FakeIntersectionObserver {
  private readonly record: { callback: ObserverCallback; targets: Element[] };
  constructor(callback: ObserverCallback) {
    this.record = { callback, targets: [] };
    observers.push(this.record);
  }
  observe(target: Element) {
    this.record.targets.push(target);
  }
  unobserve() {}
  disconnect() {
    this.record.targets = [];
  }
  takeRecords() {
    return [];
  }
}

/** Tells the observers watching the status line whether it is in view. */
const reportStatusLine = (inView: boolean) => {
  const statusLine = document.querySelector('[data-testid="run-step-bar"]');
  act(() => {
    for (const observer of observers) {
      if (!statusLine || !observer.targets.includes(statusLine)) continue;
      observer.callback([
        {
          isIntersecting: inView,
          target: statusLine,
          boundingClientRect: { top: inView ? 120 : -40 } as DOMRectReadOnly,
          rootBounds: { top: 41 } as DOMRectReadOnly,
        },
      ]);
    }
  });
};

const twoRuns = () => ({
  visitId: reviewVisitId,
  nodeId: "review",
  runs: [
    buildThreadRun(),
    buildThreadRun({ taskRunId: followUpTaskId, previousTaskRunId: taskId }),
  ],
});

const pageScroller = () => {
  const scroller = document.querySelector<HTMLElement>(
    '[data-testid="run-page-scroll"]',
  );
  if (!scroller) throw new Error("no page scroller");
  return scroller;
};

describe("ExecutionDetailView", () => {
  setUpDetailViewTests();

  beforeEach(() => {
    observers.length = 0;
    Object.assign(globalThis, {
      IntersectionObserver: FakeIntersectionObserver,
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "IntersectionObserver");
  });

  describe("one-page scroll", () => {
    test("the run header, status line, tabs and body share one scroller", async () => {
      fx.currentSearchParamsString = "step=review";

      const view = renderDetailView();

      await view.findByRole("tablist", { name: "Step view" });
      const scroller = within(pageScroller());
      expect(scroller.getByRole("heading", { level: 1 })).toBeTruthy();
      expect(
        scroller.getByRole("heading", { level: 2, name: "Review" }),
      ).toBeTruthy();
      expect(scroller.getByRole("tablist", { name: "Step view" })).toBeTruthy();
      expect(scroller.getByRole("tabpanel")).toBeTruthy();
      expect(view.queryByRole("button", { name: "Full screen" })).toBeNull();
      await flushAsyncWork();
    });

    test("the tab bar names the step once the status line scrolls away", async () => {
      fx.currentSearchParamsString = "step=review";

      const view = renderDetailView();

      await view.findByRole("tablist", { name: "Step view" });
      expect(view.queryByTestId("step-tabs-context")).toBeNull();

      reportStatusLine(false);
      const context = await view.findByTestId("step-tabs-context");
      expect(context.textContent).toContain("Review");

      reportStatusLine(true);
      await waitFor(() => {
        expect(view.queryByTestId("step-tabs-context")).toBeNull();
      });
      await flushAsyncWork();
    });

    test("the tab bar names the attempt only when it is an earlier one", async () => {
      const visits = [buildVisit({ id: reviewVisitId, nodeId: "review" })];
      fx.currentExecution = buildRunExecution({
        id: executionId,
        attemptNumber: 2,
        attempts: [
          buildRunAttempt({ number: 1 }),
          buildRunAttempt({ number: 2 }),
        ],
        visits,
      });
      fx.currentSearchParamsString = "attempt=1&step=review";

      const view = renderDetailView();

      await view.findByRole("tablist", { name: "Step view" });
      reportStatusLine(false);
      const context = await view.findByTestId("step-tabs-context");
      expect(within(context).getByText("Attempt #1")).toBeTruthy();

      fx.currentSearchParamsString = "step=review";
      rerenderDetailView(view);
      await waitFor(() => {
        expect(view.getByTestId("step-tabs-context").textContent).toBe(
          "Review",
        );
      });
      await flushAsyncWork();
    });

    test("changing tab scrolls the page back to the top", async () => {
      fx.currentSearchParamsString = "step=review&view=io";

      const view = renderDetailView();

      await view.findByRole("tabpanel");
      const scroller = pageScroller();
      scroller.scrollTop = 300;
      expect(scroller.scrollTop).toBe(300);

      fx.currentSearchParamsString = "step=review&view=logs";
      rerenderDetailView(view);
      await view.findByRole("group", { name: "Streams" });
      expect(scroller.scrollTop).toBe(0);
      await flushAsyncWork();
    });
  });

  describe("status line", () => {
    test("reads run N of M when the step ran more than once, and the picker writes ?run=", async () => {
      fx.currentSearchParamsString = "step=review";
      fx.threadResponse = twoRuns;

      const view = renderDetailView();

      const picker = await view.findByRole("combobox", { name: "Step run" });
      await waitFor(() => {
        expect(picker.textContent).toBe("run 2 of 2");
      });

      fireEvent.keyDown(picker, { key: "ArrowDown" });
      fireEvent.click(
        await within(document.body).findByRole("option", { name: /Run 1/ }),
      );
      expect(replaceMock).toHaveBeenLastCalledWith("/?step=review&run=1", {
        scroll: false,
      });
      await flushAsyncWork();
    });

    test("names the shown run on every tab", async () => {
      fx.currentSearchParamsString = "step=review&view=io&run=1";
      fx.threadResponse = twoRuns;

      const view = renderDetailView();

      const picker = await view.findByRole("combobox", { name: "Step run" });
      await waitFor(() => {
        expect(picker.textContent).toBe("run 1 of 2");
      });
      await flushAsyncWork();
    });

    test("leaves the picker out when the step ran once", async () => {
      fx.currentSearchParamsString = "step=review";

      const view = renderDetailView();

      await view.findByRole("heading", { level: 2, name: "Review" });
      await flushAsyncWork();
      expect(view.queryByRole("combobox", { name: "Step run" })).toBeNull();
    });
  });
});
