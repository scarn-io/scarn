/**
 * The Runs page body: the URL becomes the API query, the bucket tabs show
 * their counts, an item: scope titles the page, empty lists say why, and
 * batch cancel works. The facet menus are in `runs-list-facets.test.tsx`.
 */
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { withProjectRoute } from "@/components/tasks/tasks-test-support";
import type { ProjectRun, RunsCounts } from "./runs-api";
import {
  automationId,
  buildCounts,
  buildRun,
  id,
  itemId,
  pipelineId,
  viewerId,
} from "./runs-list-fixtures";

const state = {
  search: "",
  requests: [] as Record<string, unknown>[],
  runs: [] as ProjectRun[],
  counts: null as RunsCounts | null,
  replaced: [] as string[],
  pushed: [] as string[],
  batchCancels: [] as string[][],
  taskCancels: [] as string[],
};

void mock.module("next/navigation", () => ({
  useRouter: () => ({
    push: (href: string) => {
      state.pushed.push(href);
    },
    replace: (href: string) => {
      state.replaced.push(href);
    },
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
      "pipeline-executions": {
        batch: {
          cancel: {
            put: ({ input }: { input: string[] }) => {
              state.batchCancels.push(input);
              return Promise.resolve({
                data: { cancelledIds: input, skippedIds: [] },
                error: null,
              });
            },
          },
        },
      },
      tasks: ({ taskId }: { taskId: string }) => ({
        cancel: {
          post: () => {
            state.taskCancels.push(taskId);
            return Promise.resolve({ data: { taskId }, error: null });
          },
        },
      }),
      projects: () => ({
        "chat-defaults": {
          get: () => Promise.resolve({ data: null, error: null }),
        },
        runs: {
          get: ({ query }: { query: Record<string, unknown> }) => {
            state.requests.push(query);
            return Promise.resolve({
              data: {
                runs: state.runs,
                nextCursor: null,
                counts: state.counts,
              },
              error: null,
            });
          },
        },
        automations: {
          get: () =>
            Promise.resolve({
              data: [
                {
                  id: automationId,
                  key: "triage",
                  title: "Triage new issues",
                  scope: "project",
                },
              ],
              error: null,
            }),
        },
      }),
    },
  }),
}));

const { cleanup, fireEvent, render, waitFor, within } =
  await import("@testing-library/react");
const { RunsList } = await import("./runs-list");

const renderList = async (
  search: string,
  isMember = true,
  permissions: string[] = [],
) => {
  state.search = search;
  const view = render(
    await withProjectRoute(
      <RunsList projectId={id("100")} />,
      permissions,
      isMember,
    ),
  );
  await waitFor(() => {
    expect(page().queryByLabelText("Loading runs")).toBeNull();
  });
  return view;
};

/** Queries `document.body` as it is now; other runs tests swap the DOM. */
const page = () => within(document.body);

describe("RunsList", () => {
  beforeEach(() => {
    state.requests = [];
    state.runs = [buildRun()];
    state.counts = buildCounts();
    state.replaced = [];
    state.pushed = [];
    state.batchCancels = [];
    state.taskCancels = [];
  });

  afterEach(() => {
    cleanup();
  });

  test("turns the URL into the API query", async () => {
    await renderList("q=is:finished+by:@me+login");
    expect(state.requests[0]).toMatchObject({
      query: "is:finished by:@me login",
    });
    expect(state.replaced).toEqual([]);
  });

  test("rewrites an old URL into `?q=` and queries what it meant", async () => {
    await renderList(
      `status=ended&whatRan=${pipelineId}&by=me&item=${itemId}&at=review&q=login`,
    );
    const query = `status:ended pipeline:${pipelineId} node:review by:@me item:${itemId} login`;
    expect(state.requests[0]).toMatchObject({ query });
    expect(state.replaced).toEqual([
      `/alice/demo/runs?q=${query.replace(/ /g, "+")}`,
    ]);
  });

  test("defaults to In progress and links each bucket with its count", async () => {
    await renderList("");
    expect(state.requests[0]).toMatchObject({ query: "is:in-progress" });
    const tablist = page().getByRole("tablist", { name: "Run status" });
    const tabs = within(tablist).getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "Needs you1",
      "In progress2",
      "Finished7",
    ]);
    expect(page().getByRole("tab", { selected: true }).textContent).toContain(
      "In progress",
    );
    expect(tabs.map((tab) => tab.getAttribute("href"))).toEqual([
      "/alice/demo/runs?q=is:needs-you",
      "/alice/demo/runs?q=",
      "/alice/demo/runs?q=is:finished",
    ]);
  });

  test("a bucket replaces `is:` and keeps the rest of the query", async () => {
    await renderList("q=is:needs-you,finished+by:@me");
    expect(page().queryByRole("tab", { selected: true })).toBeNull();
    expect(
      page()
        .getByRole("tab", { name: /Finished/ })
        .getAttribute("href"),
    ).toBe("/alice/demo/runs?q=is:finished+by:@me");
  });

  test("offers to clear the query only when it isn't the default", async () => {
    const clearLink = () =>
      page().queryByRole("link", {
        name: "Clear current search query, filters, and sorts",
      });
    await renderList("");
    expect(clearLink()).toBeNull();
    cleanup();

    await renderList("q=is:in-progress");
    expect(clearLink()).toBeNull();
    cleanup();

    await renderList("q=");
    expect(clearLink()?.getAttribute("href")).toBe("/alice/demo/runs");
  });

  test("titles the page only for an item: or schedule: scope", async () => {
    await renderList("");
    expect(page().queryByRole("heading")).toBeNull();
    cleanup();

    await renderList(`q=pipeline:${pipelineId}`);
    expect(page().queryByRole("heading")).toBeNull();
    cleanup();

    await renderList(`q=item:${itemId}`);
    expect(page().getByRole("heading").textContent).toBe("Runs for GH-12");
    expect(
      page().getByText("Fix the login bug", { selector: "p" }),
    ).toBeTruthy();
  });

  test("a row's pills and meta links add their qualifier to `q`", async () => {
    state.runs = [buildRun({ status: "failed", outcome: "E_TIMEOUT" })];
    await renderList("q=is:finished");
    const row = page().getByTestId("run-row");
    const hrefOf = (name: string) =>
      within(row).getByRole("link", { name }).getAttribute("href");
    expect(hrefOf("Ship it")).toBe(
      "/alice/demo/runs?q=is:finished+pipeline:%22Ship+it%22",
    );
    expect(hrefOf("E_TIMEOUT")).toBe(
      "/alice/demo/runs?q=is:finished+outcome:E_TIMEOUT",
    );
    expect(hrefOf("GH-12")).toBe("/alice/demo/runs?q=is:finished+item:GH-12");
    expect(hrefOf("you")).toBe("/alice/demo/runs?q=is:finished+by:@me");
    expect(page().queryByTestId("runs-column-header")).toBeNull();
  });

  test("says nothing waits on you on an empty Needs you bucket", async () => {
    state.runs = [];
    await renderList("q=is:needs-you");
    const selected = page().getByRole("tab", { selected: true });
    expect(selected.textContent).toContain("Needs you");
    expect(page().getByTestId("runs-empty").textContent).toContain(
      "Nothing here is waiting on you.",
    );
  });

  test("says what search looks at when nothing matches", async () => {
    state.runs = [];
    await renderList("q=is:finished+zebra");
    const empty = page().getByTestId("runs-empty").textContent;
    expect(empty).toContain("No runs match “zebra”.");
    expect(empty).toContain("Search looks at titles, work item keys");
  });

  test("New task links to the project root's New task page, members only", async () => {
    await renderList("");
    expect(
      page().getByRole("link", { name: "New task" }).getAttribute("href"),
    ).toBe("/alice/demo");
    expect(page().queryByLabelText("Your question")).toBeNull();
    cleanup();

    await renderList("", false);
    expect(page().queryByRole("link", { name: "New task" })).toBeNull();
  });

  describe("batch cancel", () => {
    const canCancel = ["executions:write"];
    const mixedRuns = () => [
      buildRun({ id: id("501"), title: "Running pipeline" }),
      buildRun({
        type: "step",
        id: id("601"),
        title: "Queued step",
        status: "queued",
      }),
      buildRun({
        type: "task",
        id: id("801"),
        title: "Repo question",
        workItem: null,
        status: "waiting",
      }),
      buildRun({ id: id("502"), title: "Done pipeline", status: "done" }),
    ];
    const selectButton = () => page().queryByRole("button", { name: "Select" });

    test("offers Select only to members who may write executions", async () => {
      await renderList("", true, canCancel);
      expect(selectButton()).toBeTruthy();
      cleanup();

      await renderList("", true, []);
      expect(selectButton()).toBeNull();
      cleanup();

      await renderList("", false, canCancel);
      expect(selectButton()).toBeNull();
    });

    test("gives checkboxes only to in-progress pipeline runs and Tasks", async () => {
      state.runs = mixedRuns();
      await renderList("q=", true, canCancel);
      expect(page().queryAllByRole("checkbox")).toHaveLength(0);
      fireEvent.click(page().getByRole("button", { name: "Select" }));
      const labels = page()
        .getAllByRole("checkbox")
        .map((box) => box.getAttribute("aria-label"));
      expect(labels).toEqual([
        "Select all cancellable runs",
        "Select Running pipeline",
        "Select Queued step",
        "Select Repo question",
      ]);
    });

    test("clears the selection when the query changes", async () => {
      state.runs = mixedRuns();
      const view = await renderList("q=", true, canCancel);
      fireEvent.click(page().getByRole("button", { name: "Select" }));
      fireEvent.click(page().getByLabelText("Select Running pipeline"));
      expect(page().getByRole("button", { name: "Cancel 1 run" })).toBeTruthy();

      state.search = "q=login";
      view.rerender(
        await withProjectRoute(
          <RunsList projectId={id("100")} />,
          canCancel,
          true,
        ),
      );
      await waitFor(() => {
        expect(
          page().getByRole("button", { name: "Cancel 0 runs" }),
        ).toBeTruthy();
      });
    });

    test("cancels the selection, reports it and re-reads the list", async () => {
      state.runs = mixedRuns();
      await renderList("q=", true, canCancel);
      fireEvent.click(page().getByRole("button", { name: "Select" }));
      fireEvent.click(page().getByLabelText("Select all cancellable runs"));
      fireEvent.click(page().getByRole("button", { name: "Cancel 3 runs" }));
      const requestsBefore = state.requests.length;
      fireEvent.click(page().getByRole("button", { name: "Cancel runs" }));

      await waitFor(() => {
        expect(page().getByText("Cancelled 3 runs.")).toBeTruthy();
      });
      expect(state.batchCancels).toEqual([[id("501")]]);
      expect(state.taskCancels).toEqual([id("601"), id("801")]);
      await waitFor(() => {
        expect(selectButton()).toBeTruthy();
        expect(state.requests.length).toBeGreaterThan(requestsBefore);
      });
    });
  });
});
