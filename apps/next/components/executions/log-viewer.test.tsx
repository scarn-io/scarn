/**
 * `LogViewer`'s search highlighting, line ids and `#L{n}` links. jsdom does
 * no layout, so the scroller's size and each row's position are stubbed:
 * row `L{n}` sits at `(n - 1) * ROW_HEIGHT` in the scroller's content.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { LogLineContract } from "@scarn/api/frontend-contracts";
import { installDom } from "@/tests/support/install-dom";
import type { TaskRunLogsData } from "./use-task-run-logs";

installDom({ url: "http://localhost/runs/r1?view=logs" });

const { act, cleanup, fireEvent, render } = await import(
  "@testing-library/react"
);
const { LogViewer, filterLogLines } = await import("./log-viewer");
const { findErrorLines, findLogMatches, logSearchNeedle, parseLogLineHash } =
  await import("./log-lines");

const ROW_HEIGHT = 20;
const CLIENT_HEIGHT = 400;

const line = (
  seq: number,
  content: string,
  overrides: Partial<LogLineContract> = {},
): LogLineContract => ({
  seq,
  stream: "worker",
  ts: "2026-01-01T00:00:00.000Z",
  content,
  level: "info",
  ...overrides,
});

const LINES: LogLineContract[] = [
  line(1, "Starting worker"),
  line(2, "fetch https://example.test", { stream: "ai-server" }),
  line(3, "Fetch failed: retrying fetch", { level: "error" }),
  line(4, "done"),
];

const logs = (lines: LogLineContract[]): TaskRunLogsData => ({
  lines,
  conversationEvents: [],
  loading: false,
  complete: true,
  error: "",
});

function stubScroller(lineCount: number): HTMLDivElement {
  const el = document.createElement("div");
  let scrollTop = 0;
  const scrollHeight = Math.max(CLIENT_HEIGHT, lineCount * ROW_HEIGHT);
  Object.defineProperty(el, "clientHeight", { value: CLIENT_HEIGHT });
  Object.defineProperty(el, "scrollHeight", { get: () => scrollHeight });
  Object.defineProperty(el, "scrollTop", {
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = Math.max(0, Math.min(value, scrollHeight - CLIENT_HEIGHT));
    },
  });
  el.getBoundingClientRect = () => ({ top: 0 }) as DOMRect;
  document.body.appendChild(el);
  currentScroller = el;
  return el;
}

let currentScroller: HTMLDivElement | null = null;

const originalRect = Object.getOwnPropertyDescriptor(
  window.HTMLElement.prototype,
  "getBoundingClientRect",
);

function renderViewer(
  lines: LogLineContract[],
  props: Partial<Parameters<typeof LogViewer>[0]> = {},
) {
  const scroller = stubScroller(lines.length);
  const ref = { current: scroller };
  const view = render(
    <LogViewer
      logs={logs(lines)}
      active={false}
      filter="all"
      scrollRef={ref}
      {...props}
    />,
    { container: scroller },
  );
  return { scroller, view };
}

beforeEach(() => {
  window.history.replaceState(null, "", "/runs/r1?view=logs");
  window.HTMLElement.prototype.getBoundingClientRect = function rect(
    this: HTMLElement,
  ) {
    const match = /^L(\d+)$/.exec(this.id);
    const scrollTop = currentScroller?.scrollTop ?? 0;
    const top = match ? (Number(match[1]) - 1) * ROW_HEIGHT - scrollTop : 0;
    return { top, height: ROW_HEIGHT } as DOMRect;
  };
});

afterEach(() => {
  cleanup();
  if (originalRect) {
    Object.defineProperty(
      window.HTMLElement.prototype,
      "getBoundingClientRect",
      originalRect,
    );
  } else {
    delete (window.HTMLElement.prototype as Partial<HTMLElement>)
      .getBoundingClientRect;
  }
  document.body.innerHTML = "";
});

describe("log search", () => {
  test("counts the lines whose text contains the query, case-insensitively", () => {
    const needle = logSearchNeedle("  FETCH ");
    expect(needle).toBe("fetch");
    expect(findLogMatches(LINES, needle)).toEqual([2, 3]);
    expect(findLogMatches(LINES, "")).toEqual([]);
  });

  test("counts in the filtered lines, numbered as the filter shows them", () => {
    const worker = filterLogLines(LINES, "worker");
    expect(findLogMatches(worker, "fetch")).toEqual([2]);
    expect(findErrorLines(worker)).toEqual([2]);
    expect(findErrorLines(LINES)).toEqual([3]);
  });

  test("highlights every occurrence and marks the current line", () => {
    const { view } = renderViewer(LINES, { query: "fetch", activeLine: 3 });

    const marks = view.container.querySelectorAll("mark");
    expect([...marks].map((mark) => mark.textContent)).toEqual([
      "fetch",
      "Fetch",
      "fetch",
    ]);
    expect(
      view.container.querySelector("#L3")?.getAttribute("data-current"),
    ).toBe("true");
    expect(
      view.container.querySelector("#L2")?.getAttribute("data-current"),
    ).toBeNull();
  });

  test("an empty query highlights nothing", () => {
    const { view } = renderViewer(LINES, { query: "   " });
    expect(view.container.querySelectorAll("mark")).toHaveLength(0);
  });
});

describe("line links", () => {
  test("gives each row the id L{n}, counting the filtered lines", () => {
    const { view } = renderViewer(LINES, { filter: "worker" });

    expect(view.container.querySelector("#L1")?.textContent).toContain(
      "Starting worker",
    );
    expect(view.container.querySelector("#L3")?.textContent).toContain("done");
    expect(view.container.querySelector("#L4")).toBeNull();
  });

  test("clicking a line number writes #L{n}, keeps the query and scrolls to it", () => {
    window.history.replaceState(null, "", "/runs/r1?view=logs&filter=worker");
    const many = Array.from({ length: 100 }, (_, index) =>
      line(index + 1, `line ${String(index + 1)}`),
    );
    const { scroller, view } = renderViewer(many);

    const link = view.getByRole("link", { name: "Link to line 60" });
    expect(link.getAttribute("href")).toBe("#L60");
    fireEvent.click(link);

    expect(window.location.search).toBe("?view=logs&filter=worker");
    expect(window.location.hash).toBe("#L60");
    expect(scroller.scrollTop).toBe(59 * ROW_HEIGHT - CLIENT_HEIGHT / 2);
  });

  test("a #L{n} hash on load scrolls to that line once it has arrived", async () => {
    window.history.replaceState(null, "", "/runs/r1?view=logs#L80");
    const many = Array.from({ length: 100 }, (_, index) =>
      line(index + 1, `line ${String(index + 1)}`),
    );
    const scroller = stubScroller(many.length);
    const ref = { current: scroller };
    const view = render(
      <LogViewer
        logs={{ ...logs(many.slice(0, 10)), complete: false }}
        active
        filter="all"
        scrollRef={ref}
      />,
      { container: scroller },
    );
    view.rerender(
      <LogViewer logs={logs(many)} active filter="all" scrollRef={ref} />,
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(scroller.scrollTop).toBe(79 * ROW_HEIGHT - CLIENT_HEIGHT / 2);
  });

  test("a later #L{n} hash change scrolls to that line", () => {
    const many = Array.from({ length: 100 }, (_, index) =>
      line(index + 1, `line ${String(index + 1)}`),
    );
    const { scroller } = renderViewer(many);

    act(() => {
      window.history.replaceState(null, "", "/runs/r1?view=logs#L40");
      window.dispatchEvent(new window.HashChangeEvent("hashchange"));
    });

    expect(scroller.scrollTop).toBe(39 * ROW_HEIGHT - CLIENT_HEIGHT / 2);
  });

  test("changing the filter drops the hash, since its number no longer holds", () => {
    window.history.replaceState(null, "", "/runs/r1?view=logs#L2");
    const { scroller, view } = renderViewer(LINES);
    const ref = { current: scroller };

    view.rerender(
      <LogViewer
        logs={logs(LINES)}
        active={false}
        filter="worker"
        scrollRef={ref}
      />,
    );

    expect(window.location.hash).toBe("");
  });

  test("parses only #L{n} hashes", () => {
    expect(parseLogLineHash("#L42")).toBe(42);
    expect(parseLogLineHash("#L0")).toBeNull();
    expect(parseLogLineHash("#details")).toBeNull();
    expect(parseLogLineHash("")).toBeNull();
  });
});
