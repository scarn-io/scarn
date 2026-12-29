/**
 * The Runs list polls while the tab is visible, pauses while it is hidden,
 * refreshes on inbox changes, and reads the page its cursor names.
 */
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { installDom as installTestDom } from "@/tests/support/install-dom";

const POLL_MS = 30;
const projectId = "019e9a92-b432-73e8-9341-3519156fa600";

type RunsGetQuery = Record<string, unknown>;
let requests: RunsGetQuery[] = [];

const counts = {
  buckets: { "needs-you": 0, "in-progress": 0, finished: 0 },
  total: 0,
  overall: { inProgress: 0, needsYou: false },
  startedBy: [],
  startedByUsers: [],
  whatRan: [],
  kinds: [],
  outcomes: [],
};

const fakeRun = (n: number) => ({ id: `run-${String(n)}` });

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      projects: () => ({
        runs: {
          get: ({ query }: { query: RunsGetQuery }) => {
            requests.push(query);
            const paging = query["before"] !== undefined;
            return Promise.resolve({
              data: {
                runs: paging ? [fakeRun(2)] : [fakeRun(1)],
                nextCursor: paging ? null : "cursor-1",
                counts,
              },
              error: null,
            });
          },
        },
      }),
    },
  }),
}));

const originalEvent = globalThis.Event;
let hidden = false;

installDom();
const { act, cleanup, renderHook, waitFor } =
  await import("@testing-library/react");
const { useProjectRuns } = await import("./use-project-runs");
const { notifyInboxChanged } = await import("@/components/inbox/inbox-api");

function installDom() {
  const dom = installTestDom();
  Object.defineProperty(dom.window.document, "hidden", {
    configurable: true,
    get: () => hidden,
  });
  Object.assign(globalThis, {
    Event: dom.window.Event,
  });
}

function setHidden(value: boolean) {
  hidden = value;
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

async function idle(ms: number) {
  await act(async () => {
    await Bun.sleep(ms);
  });
}

const inProgressQuery = { query: "is:in-progress" };

describe("useProjectRuns", () => {
  beforeEach(() => {
    requests = [];
    hidden = false;
    installDom();
  });

  afterEach(() => {
    cleanup();
  });

  afterAll(() => {
    globalThis.Event = originalEvent;
  });

  test("loads the first page with the query", async () => {
    const { result } = renderHook(() =>
      useProjectRuns(projectId, { query: "login" }, 60_000),
    );
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    expect(result.current.runs).toHaveLength(1);
    expect(result.current.nextCursor).toBe("cursor-1");
    expect(requests[0]).toEqual({ query: "login", limit: 25 });
  });

  test("polls while visible", async () => {
    renderHook(() => useProjectRuns(projectId, inProgressQuery, POLL_MS));
    await waitFor(() => {
      expect(requests.length).toBeGreaterThanOrEqual(3);
    });
  });

  test("a hidden tab skips due polls, then refreshes once on becoming visible", async () => {
    renderHook(() => useProjectRuns(projectId, inProgressQuery, POLL_MS));
    await waitFor(() => {
      expect(requests).toHaveLength(1);
    });

    setHidden(true);
    await idle(POLL_MS * 4);
    expect(requests).toHaveLength(1);

    setHidden(false);
    await waitFor(
      () => {
        expect(requests).toHaveLength(2);
      },
      { interval: 5 },
    );
  });

  test("mounting in a hidden tab waits until it becomes visible", async () => {
    hidden = true;
    renderHook(() => useProjectRuns(projectId, inProgressQuery, POLL_MS));
    await idle(POLL_MS * 3);
    expect(requests).toHaveLength(0);

    setHidden(false);
    await waitFor(() => {
      expect(requests).toHaveLength(1);
    });
  });

  test("notifyInboxChanged refreshes the list", async () => {
    renderHook(() => useProjectRuns(projectId, inProgressQuery, 60_000));
    await waitFor(() => {
      expect(requests).toHaveLength(1);
    });

    act(() => {
      notifyInboxChanged();
    });
    await waitFor(() => {
      expect(requests).toHaveLength(2);
    });
  });

  test("reads the page `before` names, and a refresh re-reads that page", async () => {
    const { result } = renderHook(() =>
      useProjectRuns(
        projectId,
        { query: "is:in-progress", before: "cursor-1" },
        60_000,
      ),
    );
    await waitFor(() => {
      expect(result.current.runs.map((run) => String(run.id))).toEqual([
        "run-2",
      ]);
    });
    expect(result.current.nextCursor).toBeNull();
    expect(requests[0]).toEqual({
      query: "is:in-progress",
      before: "cursor-1",
      limit: 25,
    });

    act(() => {
      result.current.refresh();
    });
    await waitFor(() => {
      expect(requests).toHaveLength(2);
    });
    expect(requests[1]).toEqual(requests[0]);
  });

  test("a new query reloads at once and shows loading until it arrives", async () => {
    const { result, rerender } = renderHook(
      ({ q }: { q: string }) =>
        useProjectRuns(projectId, { query: `is:in-progress ${q}` }, 60_000),
      { initialProps: { q: "a" } },
    );
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    rerender({ q: "b" });
    expect(result.current.loading).toBe(true);
    await waitFor(() => {
      expect(requests.at(-1)).toMatchObject({ query: "is:in-progress b" });
      expect(result.current.loading).toBe(false);
    });
  });
});
