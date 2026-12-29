/**
 * The Runs list header's facet menus: all six always show, each lists its
 * values with the API's counts, and every option links to the query with
 * that value toggled.
 */
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { withProjectRoute } from "@/components/tasks/tasks-test-support";
import type { ProjectRun, RunsCounts } from "./runs-api";
import {
  automationId,
  buildCounts,
  buildRun,
  id,
  pipelineId,
  viewerId,
} from "./runs-list-fixtures";

const state = {
  search: "",
  runs: [] as ProjectRun[],
  counts: null as RunsCounts | null,
};

void mock.module("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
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
              },
              error: null,
            }),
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

const page = () => within(document.body);

const renderList = async (search: string) => {
  state.search = search;
  render(await withProjectRoute(<RunsList projectId={id("100")} />));
  await waitFor(() => {
    expect(page().queryByLabelText("Loading runs")).toBeNull();
  });
  await waitFor(() => {
    expect(page().getAllByTestId("runs-tab-count")[0]?.textContent).not.toBe(
      "–",
    );
  });
};

const openFacetMenu = (name: string) => {
  fireEvent.click(page().getByRole("button", { name: new RegExp(name) }));
  return within(page().getByRole("menu", { name }));
};

describe("RunsList facet menus", () => {
  beforeEach(() => {
    state.runs = [buildRun()];
    state.counts = buildCounts();
  });

  afterEach(() => {
    cleanup();
  });

  test("shows every facet menu, wrapping rather than hiding any", async () => {
    await renderList("");
    const menus = page().getAllByTestId("runs-facet-menu");
    expect(menus.map((menu) => menu.textContent)).toEqual([
      "Started by",
      "Pipeline",
      "Step",
      "Status",
      "Kind",
      "Sort",
    ]);
    expect(
      within(page().getByTestId("runs-list-header")).getByTestId(
        "runs-facet-menus",
      ),
    ).toBeTruthy();
  });

  test("lists who started runs with their counts and toggles one into q", async () => {
    await renderList("q=is:finished");
    const menu = openFacetMenu("Started by");
    const options = menu.getAllByRole("menuitemcheckbox");
    expect(options.map((option) => option.textContent)).toEqual([
      "You1",
      "Scheduled0",
      "Triage new issuesproject1",
    ]);
    expect(
      menu.getByRole("menuitemcheckbox", { name: /You/ }).getAttribute("href"),
    ).toBe("/alice/demo/runs?q=is:finished+by:@me");
    expect(
      menu
        .getByRole("menuitemcheckbox", { name: /Triage/ })
        .getAttribute("href"),
    ).toBe("/alice/demo/runs?q=is:finished+by:%22Triage+new+issues%22");
  });

  test("adds a second value to a multi-value facet and offers Clear", async () => {
    await renderList("q=by:@me+status:running");
    expect(
      page().getByRole("button", { name: /Started by/ }).textContent,
    ).toContain("1");
    const menu = openFacetMenu("Started by");
    const you = menu.getByRole("menuitemcheckbox", { name: /You/ });
    expect(you.getAttribute("aria-checked")).toBe("true");
    expect(you.getAttribute("href")).toBe("/alice/demo/runs?q=status:running");
    expect(
      menu
        .getByRole("menuitemcheckbox", { name: /Scheduled/ })
        .getAttribute("href"),
    ).toBe("/alice/demo/runs?q=by:@me,scheduled+status:running");
    expect(
      page().getByRole("link", { name: "Clear" }).getAttribute("href"),
    ).toBe("/alice/demo/runs?q=status:running");
  });

  test("lists pipelines by name, selecting one an old link named by id", async () => {
    await renderList(`q=by:@me+pipeline:${pipelineId}`);
    const menu = openFacetMenu("Pipeline");
    const shipIt = menu.getByRole("menuitemcheckbox", { name: /Ship it/ });
    expect(shipIt.textContent).toBe("Ship it1");
    expect(shipIt.getAttribute("aria-checked")).toBe("true");
    expect(shipIt.getAttribute("href")).toBe("/alice/demo/runs?q=by:@me");
  });

  test("lists steps by name, writing the name into q", async () => {
    await renderList("q=");
    const menu = openFacetMenu("Step");
    expect(
      menu.getAllByRole("menuitemcheckbox").map((option) => option.textContent),
    ).toEqual(["Busy step1", "Idle step1"]);
    expect(
      menu.getByRole("menuitemcheckbox", { name: /Busy/ }).getAttribute("href"),
    ).toBe("/alice/demo/runs?q=step:%22Busy+step%22");
  });

  test("lists every status with its count", async () => {
    await renderList("q=");
    const menu = openFacetMenu("Status");
    const options = menu.getAllByRole("menuitemcheckbox");
    expect(options).toHaveLength(8);
    expect(options[2]?.textContent).toBe("Running2");
    expect(options[2]?.getAttribute("href")).toBe(
      "/alice/demo/runs?q=status:running",
    );
  });

  test("Sort swaps its single value and shows no counts", async () => {
    await renderList("q=sort:created-desc");
    const menu = openFacetMenu("Sort");
    expect(menu.queryAllByTestId("runs-facet-count")).toHaveLength(0);
    expect(
      menu
        .getByRole("menuitemcheckbox", { name: "Oldest" })
        .getAttribute("href"),
    ).toBe("/alice/demo/runs?q=sort:created-asc");
  });

  test("filters a long facet list as you type", async () => {
    state.counts = buildCounts({
      startedByUsers: ["bob", "carol", "dave", "erin"].map((label, index) => ({
        userId: id(String(910 + index)),
        label,
        inProgress: 0,
        needsYou: false,
        count: index,
      })),
    });
    await renderList("q=");
    const menu = openFacetMenu("Started by");
    fireEvent.change(page().getByLabelText("Filter started by"), {
      target: { value: "car" },
    });
    expect(
      menu.getAllByRole("menuitemcheckbox").map((option) => option.textContent),
    ).toEqual(["carolperson1"]);
  });
});
