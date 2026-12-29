/**
 * The Runs list's footer and empty states: Previous / Next page with the
 * cursor in the URL and show the rows' range, an empty list says whether
 * nothing matched or the project has no runs yet, and the ProTip shows.
 */
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { withProjectRoute } from "@/components/tasks/tasks-test-support";
import type { ProjectRun, RunsCounts } from "./runs-api";
import { buildCounts, buildRun, id, viewerId } from "./runs-list-fixtures";

const state = {
  search: "",
  runs: [] as ProjectRun[],
  counts: null as RunsCounts | null,
  cursors: {} as Record<string, string | null>,
  requests: [] as Record<string, unknown>[],
  pushed: [] as string[],
  backs: 0,
};

void mock.module("next/navigation", () => ({
  useRouter: () => ({
    push: (href: string) => {
      state.pushed.push(href);
    },
    back: () => {
      state.backs += 1;
    },
    replace: () => {},
    refresh: () => {},
  }),
  usePathname: () => "/alice/demo/runs",
  useSearchParams: () => new URLSearchParams(state.search),
  notFound: () => {
    throw new Error("notFound");
  },
}));

void mock.module("@/app/_lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: { user: { id: viewerId } } }) },
}));

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      projects: () => ({
        runs: {
          get: ({ query }: { query: Record<string, unknown> }) => {
            state.requests.push(query);
            const before =
              typeof query["before"] === "string" ? query["before"] : "";
            return Promise.resolve({
              data: {
                runs: state.runs,
                nextCursor: state.cursors[before] ?? null,
                counts: state.counts,
                problems: [],
              },
              error: null,
            });
          },
        },
        automations: { get: () => Promise.resolve({ data: [], error: null }) },
      }),
    },
  }),
}));

const { cleanup, fireEvent, render, waitFor, within } =
  await import("@testing-library/react");
const { RunsList } = await import("./runs-list");

const page = () => within(document.body);
const range = () => page().getByTestId("runs-range").textContent;
const previous = () =>
  page().getByRole<HTMLButtonElement>("button", { name: "Previous" });
const next = () =>
  page().getByRole<HTMLButtonElement>("button", { name: "Next" });

const listElement = async () =>
  await withProjectRoute(<RunsList projectId={id("100")} />);

const renderList = async (search: string) => {
  state.search = search;
  const view = render(await listElement());
  await waitFor(() => {
    expect(page().queryByLabelText("Loading runs")).toBeNull();
  });
  return view;
};

const navigate = async (
  view: Awaited<ReturnType<typeof renderList>>,
  search: string,
) => {
  state.search = search;
  view.rerender(await listElement());
  await waitFor(() => {
    expect(state.requests.at(-1)?.["before"]).toBe(
      new URLSearchParams(search).get("cursor") ?? undefined,
    );
    expect(page().queryByLabelText("Loading runs")).toBeNull();
  });
};

const pageOfRuns = (count: number) =>
  Array.from({ length: count }, (_, n) =>
    buildRun({ id: id(String(500 + n)), title: `Run ${String(n)}` }),
  );

describe("RunsList paging", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    state.runs = pageOfRuns(25);
    state.counts = buildCounts({ total: 80 });
    state.cursors = { "": "c1", c1: "c2" };
    state.requests = [];
    state.pushed = [];
    state.backs = 0;
  });

  afterEach(() => {
    cleanup();
  });

  test("the first page reads 25 rows, shows 1–25 of N, and can't go back", async () => {
    await renderList("");
    expect(state.requests[0]).toEqual({ query: "is:in-progress", limit: 25 });
    expect(range()).toBe("1–25 of 80");
    expect(previous().disabled).toBe(true);
    expect(next().disabled).toBe(false);
  });

  test("Next pushes the cursor into the URL and the next page shows 26–50", async () => {
    const view = await renderList("q=is:finished");
    fireEvent.click(next());
    expect(state.pushed).toEqual(["/alice/demo/runs?q=is:finished&cursor=c1"]);

    await navigate(view, "q=is:finished&cursor=c1");
    expect(state.requests.at(-1)).toMatchObject({
      query: "is:finished",
      before: "c1",
    });
    expect(range()).toBe("26–50 of 80");
    expect(previous().disabled).toBe(false);
  });

  test("Previous after Next goes back through history", async () => {
    const view = await renderList("");
    fireEvent.click(next());
    await navigate(view, "cursor=c1");
    fireEvent.click(previous());
    expect(state.backs).toBe(1);
    expect(state.pushed).toEqual(["/alice/demo/runs?cursor=c1"]);
  });

  test("Previous on a page Next opened, reached again after leaving the list, opens the page before it", async () => {
    const view = await renderList("");
    fireEvent.click(next());
    await navigate(view, "cursor=c1");
    fireEvent.click(next());
    await navigate(view, "cursor=c2");
    await navigate(view, "q=is:finished");

    state.pushed = [];
    await navigate(view, "cursor=c2");
    expect(range()).toBe("51–75 of 80");
    fireEvent.click(previous());
    expect(state.backs).toBe(0);
    expect(state.pushed).toEqual(["/alice/demo/runs?cursor=c1"]);
  });

  test("a shared link to a later page goes back to the first page", async () => {
    await renderList("q=is:finished&cursor=c1");
    expect(range()).toBe("25 of 80");
    fireEvent.click(previous());
    expect(state.backs).toBe(0);
    expect(state.pushed).toEqual(["/alice/demo/runs?q=is:finished"]);
  });

  test("the last page can't go further", async () => {
    state.cursors = {};
    state.runs = pageOfRuns(10);
    state.counts = buildCounts({ total: 10 });
    await renderList("");
    expect(range()).toBe("1–10 of 10");
    expect(next().disabled).toBe(true);
  });

  test("changing the query drops the cursor", async () => {
    await renderList("q=is:finished&cursor=c1");
    const bucket = page().getByRole("tab", { name: /Needs you/ });
    expect(bucket.getAttribute("href")).toBe("/alice/demo/runs?q=is:needs-you");
    const input = page().getByLabelText<HTMLInputElement>("Search runs");
    fireEvent.change(input, { target: { value: "is:finished login" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(state.pushed).toEqual(["/alice/demo/runs?q=is:finished+login"]);
  });

  test("shows the ProTip under the list", async () => {
    await renderList("");
    expect(page().getByTestId("runs-protip").textContent).toContain(
      "ProTip! Type / to search",
    );
  });
});

describe("RunsList empty states", () => {
  const noRuns = () =>
    buildCounts({
      total: 0,
      buckets: { "needs-you": 0, "in-progress": 0, finished: 0 },
      statuses: {
        "needs-you": 0,
        waiting: 0,
        running: 0,
        queued: 0,
        done: 0,
        ended: 0,
        failed: 0,
        cancelled: 0,
      },
    });

  beforeEach(() => {
    state.runs = [];
    state.cursors = {};
    state.requests = [];
  });

  afterEach(() => {
    cleanup();
  });

  test("says No results with a hint when filters match nothing", async () => {
    state.counts = buildCounts({ total: 0 });
    await renderList("q=is:finished+pipeline:Other");
    const empty = page().getByTestId("runs-empty").textContent;
    expect(empty).toContain("No results");
    expect(empty).toContain("Try adjusting your search filters");
    expect(page().queryByRole("navigation", { name: "Pagination" })).toBeNull();
  });

  test("says No results when filters narrow a project that has runs elsewhere", async () => {
    state.counts = noRuns();
    await renderList("q=is:finished+pipeline:Other");
    expect(page().getByTestId("runs-empty").textContent).toContain(
      "No results",
    );
  });

  test("shows the first-run state when the project has no runs at all", async () => {
    state.counts = noRuns();
    await renderList("");
    expect(page().getByTestId("runs-empty").textContent).toContain(
      "No runs yet",
    );
  });
});
