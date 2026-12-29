/**
 * The Runs list's search box: it holds the whole query, writes it on Enter,
 * suggests values from the counts, shows the API's problems, and offers
 * fixed views.
 */
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { withProjectRoute } from "@/components/tasks/tasks-test-support";
import type { ProjectRun, RunsCounts } from "./runs-api";
import { buildCounts, buildRun, id, viewerId } from "./runs-list-fixtures";

const state = {
  search: "",
  runs: [] as ProjectRun[],
  counts: null as RunsCounts | null,
  problems: [] as string[],
  pushed: [] as string[],
};

void mock.module("next/navigation", () => ({
  useRouter: () => ({
    push: (href: string) => {
      state.pushed.push(href);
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
          get: () =>
            Promise.resolve({
              data: {
                runs: state.runs,
                nextCursor: null,
                counts: state.counts,
                problems: state.problems,
              },
              error: null,
            }),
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
const input = () => page().getByLabelText<HTMLInputElement>("Search runs");

const renderList = async (search: string) => {
  state.search = search;
  render(await withProjectRoute(<RunsList projectId={id("100")} />));
  await waitFor(() => {
    expect(page().queryByLabelText("Loading runs")).toBeNull();
  });
};

describe("RunsList search", () => {
  beforeEach(() => {
    state.runs = [buildRun()];
    state.counts = buildCounts();
    state.problems = [];
    state.pushed = [];
  });

  afterEach(() => {
    cleanup();
  });

  test("shows the whole query and writes it on Enter, not while typing", async () => {
    await renderList("q=is:finished+old");
    expect(input().value).toBe("is:finished old");
    fireEvent.change(input(), { target: { value: " is:finished login " } });
    expect(state.pushed).toEqual([]);
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(state.pushed).toEqual(["/alice/demo/runs?q=is:finished+login"]);
  });

  test("shows what the API ignored under the box", async () => {
    state.problems = ["Unknown qualifier “colour:”"];
    await renderList("q=colour:red");
    expect(page().getByTestId("runs-query-problems").textContent).toContain(
      "Unknown qualifier “colour:”",
    );
  });

  test("suggests real pipeline names from the counts", async () => {
    await renderList("q=");
    fireEvent.focus(input());
    fireEvent.change(input(), {
      target: { value: "pipeline:", selectionStart: 9 },
    });
    expect(page().getByRole("option", { name: /Ship it/ })).toBeTruthy();
  });

  test("Views links to fixed queries", async () => {
    await renderList("");
    fireEvent.click(page().getByRole("button", { name: /Views/ }));
    const views = within(
      page().getByRole("navigation", { name: "Saved views" }),
    );
    expect(
      views.getByRole("link", { name: /Started by you/ }).getAttribute("href"),
    ).toBe("/alice/demo/runs?q=by:@me");
    expect(
      views
        .getByRole("link", { name: /In progress/ })
        .getAttribute("aria-current"),
    ).toBe("page");
  });
});
