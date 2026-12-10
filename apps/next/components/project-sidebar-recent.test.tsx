import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { cleanup, render, waitFor, within } from "@testing-library/react";
import { installDom } from "@/tests/support/install-dom";

type RunsGetQuery = Record<string, unknown>;
const requests: RunsGetQuery[] = [];
let mockRuns: unknown[] = [];

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      projects: () => ({
        runs: {
          get: ({ query }: { query: RunsGetQuery }) => {
            requests.push(query);
            return Promise.resolve({
              data: { runs: mockRuns, nextCursor: null, counts: null },
              error: null,
            });
          },
        },
      }),
    },
  }),
}));

const projectId = "019e9a92-b432-73e8-9341-3519156fa900";
const { ProjectSidebarRecent } = await import("./project-sidebar-recent");

const minutesAgo = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

const run = (overrides: Record<string, unknown>) => ({
  id: "run-1",
  title: "Fix the login bug",
  status: "running",
  href: "runs/run-1",
  updatedAt: minutesAgo(5),
  workItem: null,
  ...overrides,
});

describe("ProjectSidebarRecent", () => {
  beforeEach(() => {
    const dom = installDom({
      url: "https://app.scarn.io/",
      pretendToBeVisual: true,
    });
    Object.assign(globalThis, { location: dom.window.location });
    requests.length = 0;
    mockRuns = [];
  });

  afterEach(() => {
    cleanup();
  });

  const renderRecent = () =>
    render(
      <ProjectSidebarRecent
        username="alice"
        projectSlug="project-1"
        projectId={projectId}
      />,
    );

  test("reads the five newest runs across every status", async () => {
    renderRecent();

    await waitFor(() => {
      expect(requests).toEqual([{ status: "all", limit: 5 }]);
    });
  });

  test("lists each run with its status, work item key or Task, title and age, linking to its page", async () => {
    mockRuns = [
      run({
        id: "run-1",
        title: "Fix the login bug",
        status: "failed",
        href: "runs/run-1",
        updatedAt: minutesAgo(5),
        workItem: { id: "wi-1", platformKey: "ENG-12", parent: null },
      }),
      run({
        id: "task-2",
        title: "Tidy the README",
        status: "done",
        href: "runs/tasks/task-2",
        updatedAt: minutesAgo(120),
      }),
    ];

    const view = renderRecent();

    const rows = await view.findAllByTestId("sidebar-recent-run");
    expect(rows.map((row) => row.getAttribute("href"))).toEqual([
      "/alice/project-1/runs/run-1",
      "/alice/project-1/runs/tasks/task-2",
    ]);
    const [first, second] = rows.map((row) => within(row));
    expect(first?.getByText("ENG-12")).toBeTruthy();
    expect(
      first?.getByText("Fix the login bug", { exact: false }),
    ).toBeTruthy();
    expect(first?.getByText("5m")).toBeTruthy();
    expect(second?.getByText("Task")).toBeTruthy();
    expect(second?.getByText("Tidy the README", { exact: false })).toBeTruthy();
    expect(second?.getByText("2h")).toBeTruthy();
    expect(
      view.getByRole("img", { name: "Failed" }).getAttribute("data-status"),
    ).toBe("failed");
    expect(
      view.getByRole("img", { name: "Done" }).getAttribute("data-status"),
    ).toBe("done");
  });

  test("shows an empty state when the project has no runs", async () => {
    const view = renderRecent();

    expect(await view.findByText("No runs yet")).toBeTruthy();
    expect(view.queryAllByTestId("sidebar-recent-run")).toEqual([]);
  });

  test("shows no empty state while the first page loads", () => {
    const view = renderRecent();

    expect(view.getByText("Recent")).toBeTruthy();
    expect(view.queryByText("No runs yet")).toBeNull();
  });
});
