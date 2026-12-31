/**
 * Where the page's scroller starts on each attempt. jsdom does no layout, so
 * every element reports the same `scrollHeight`.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  parseUuidV7,
  type PipelineExecutionContract,
} from "@scarn/api/frontend-contracts";
import {
  conversationId,
  executionId,
  fx,
  getLogsMock,
  reviewVisitId,
  taskId,
} from "./execution-detail-view-fixtures";
import {
  conversationLines,
  dom,
  flushAsyncWork,
  renderDetailView,
  rerenderDetailView,
  setUpDetailViewTests,
  waitFor,
} from "./execution-detail-view-fixtures-dom";
import {
  buildRunAttempt,
  buildRunExecution,
  buildVisit,
  buildVisitTask,
} from "./execution-detail-view.test-helpers";

const PAGE_HEIGHT = 2000;
const at = (second: number) =>
  `2026-06-05T12:00:${String(second).padStart(2, "0")}.000Z`;

/** `review` ran in attempt 1 and every attempt since carried it. */
const carriedThrough = (attempts: number): PipelineExecutionContract =>
  buildRunExecution({
    id: executionId,
    runStatus: "failed",
    status: "failed",
    attemptNumber: attempts,
    attempts: Array.from({ length: attempts }, (_, index) =>
      buildRunAttempt({
        number: index + 1,
        status: "failed",
        startedAt: at(index * 10),
        completedAt: at(index * 10 + 5),
      }),
    ),
    visits: [
      buildVisit({
        id: reviewVisitId,
        nodeId: "review",
        conversationId: parseUuidV7(conversationId),
        tasks: [buildVisitTask({ taskId })],
        createdAt: at(1),
      }),
    ],
  });

const pageScroller = () => {
  const scroller = document.querySelector<HTMLElement>(
    '[data-testid="run-page-scroll"]',
  );
  if (!scroller) throw new Error("no page scroller");
  return scroller;
};

const open = async (search: string) => {
  fx.currentSearchParamsString = search;
  const view = renderDetailView();
  await waitFor(() => {
    expect(view.getByText("All good.")).toBeTruthy();
  });
  await flushAsyncWork();
  return view;
};

const goTo = async (
  view: ReturnType<typeof renderDetailView>,
  search: string,
) => {
  fx.currentSearchParamsString = search;
  rerenderDetailView(view);
  await flushAsyncWork();
};

describe("ExecutionDetailView attempts", () => {
  setUpDetailViewTests();

  beforeEach(() => {
    Object.defineProperty(dom.window.HTMLElement.prototype, "scrollHeight", {
      configurable: true,
      get: () => PAGE_HEIGHT,
    });
    fx.currentExecution = carriedThrough(3);
    fx.logLines = conversationLines([
      { kind: "message", id: "m1", role: "assistant", createdMs: 1 },
      {
        kind: "text",
        messageId: "m1",
        partId: "p1",
        role: "assistant",
        text: "All good.",
      },
    ]);
  });
  afterEach(() => {
    Reflect.deleteProperty(dom.window.HTMLElement.prototype, "scrollHeight");
  });

  test("the latest attempt opens at the bottom", async () => {
    await open("step=review");
    expect(getLogsMock).toHaveBeenCalled();
    expect(pageScroller().scrollTop).toBe(PAGE_HEIGHT);
  });

  test("an earlier attempt opens at the top and stays there as it loads", async () => {
    await open("attempt=1&step=review");
    expect(pageScroller().scrollTop).toBe(0);
  });

  test("switching attempts on a carried step goes to where each one opens", async () => {
    const view = await open("step=review");

    await goTo(view, "attempt=2&step=review");
    expect(pageScroller().scrollTop).toBe(0);

    pageScroller().scrollTop = 300;
    await goTo(view, "attempt=1&step=review");
    expect(pageScroller().scrollTop).toBe(0);

    await goTo(view, "step=review");
    expect(pageScroller().scrollTop).toBe(PAGE_HEIGHT);
  });

  test("re-rendering an attempt leaves the reader where they were", async () => {
    const view = await open("attempt=1&step=review");
    pageScroller().scrollTop = 300;
    await goTo(view, "attempt=1&step=review");
    expect(pageScroller().scrollTop).toBe(300);
  });
});
