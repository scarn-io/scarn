import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { cleanup, render, waitFor, within } from "@testing-library/react";
import { installDom } from "@/tests/support/install-dom";

let mockPathname = "/alice/project-1/work-items";

void mock.module("next/navigation", () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push() {}, replace() {}, prefetch() {} }),
  useSearchParams: () => new URLSearchParams(),
}));

let mockBadgeCount = 0;
const summaryCalls: string[] = [];
const runsCalls: string[] = [];

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      projects: ({ projectId }: { projectId: string }) => ({
        runs: {
          get: () => {
            runsCalls.push(projectId);
            return Promise.resolve({
              data: { runs: [], nextCursor: null, counts: null },
              error: null,
            });
          },
        },
        inbox: {
          summary: {
            get: () => {
              summaryCalls.push(projectId);
              return Promise.resolve({
                data: {
                  waitingOnMe: 0,
                  failedStartedByMe: 0,
                  pipelineWaitsOnMe: 0,
                  workItemsWaitingOnMe: mockBadgeCount,
                  badgeCount: mockBadgeCount,
                  waitingOnOthers: 0,
                },
                error: null,
              });
            },
          },
        },
      }),
    },
  }),
}));

const projectId = "019e9a92-b432-73e8-9341-3519156fa900";
const { ProjectSidebarFooter, ProjectSidebarNav } =
  await import("./project-sidebar-nav");
const { SidebarRailContext } = await import("./sidebar-nav");

describe("ProjectSidebarNav", () => {
  beforeEach(() => {
    const dom = installDom({
      url: "https://app.scarn.io/",
      pretendToBeVisual: true,
    });
    Object.assign(globalThis, { location: dom.window.location });
    mockPathname = "/alice/project-1/work-items";
    mockBadgeCount = 0;
    summaryCalls.length = 0;
    runsCalls.length = 0;
  });

  afterEach(() => {
    cleanup();
  });

  const renderNav = ({
    isMember = true,
    isDemoProject = false,
    rail = false,
  }: { isMember?: boolean; isDemoProject?: boolean; rail?: boolean } = {}) =>
    render(
      <SidebarRailContext.Provider value={rail}>
        <ProjectSidebarNav
          username="alice"
          projectSlug="project-1"
          projectId={projectId}
          isMember={isMember}
          isDemoProject={isDemoProject}
        />
      </SidebarRailContext.Provider>,
    );

  const hrefs = (view: ReturnType<typeof renderNav>) =>
    view.getAllByRole("link").map((link) => link.getAttribute("href"));

  test("lists New task, Inbox, Work Items, Runs, Pipelines and Environments for a member, without Overview", () => {
    const view = renderNav();

    expect(hrefs(view)).toEqual([
      "/alice/project-1",
      "/alice/project-1/inbox",
      "/alice/project-1/work-items",
      "/alice/project-1/runs",
      "/alice/project-1/pipelines",
      "/alice/project-1/environments",
    ]);
    expect(view.queryByRole("link", { name: "Overview" })).toBeNull();
    expect(view.queryByRole("link", { name: "Settings" })).toBeNull();
  });

  test("puts Overview first on the demo project, whose root is its tour", () => {
    const view = renderNav({ isDemoProject: true });

    expect(hrefs(view)).toEqual([
      "/alice/project-1/tour",
      "/alice/project-1/inbox",
      "/alice/project-1/work-items",
      "/alice/project-1/runs",
      "/alice/project-1/pipelines",
      "/alice/project-1/environments",
    ]);
  });

  test("has no Executions, Tasks, or Conversations links", () => {
    const view = renderNav({ isDemoProject: true });

    expect(view.queryByRole("link", { name: "Executions" })).toBeNull();
    expect(view.queryByRole("link", { name: "Tasks" })).toBeNull();
    expect(view.queryByRole("link", { name: "Conversations" })).toBeNull();
  });

  test("labels the pipelines link Pipelines & Automations", () => {
    const view = renderNav();

    expect(
      view
        .getByRole("link", { name: "Pipelines & Automations" })
        .getAttribute("href"),
    ).toBe("/alice/project-1/pipelines");
  });

  test("shows only Work Items and Runs for a non-member viewer of a non-demo project", () => {
    const view = renderNav({ isMember: false });

    expect(hrefs(view)).toEqual([
      "/alice/project-1/work-items",
      "/alice/project-1/runs",
    ]);
  });

  test("shows Overview, Work Items, and Runs for a non-member viewer of the demo project", () => {
    const view = renderNav({ isMember: false, isDemoProject: true });

    expect(hrefs(view)).toEqual([
      "/alice/project-1/tour",
      "/alice/project-1/work-items",
      "/alice/project-1/runs",
    ]);
  });

  test("marks New task active only on the project root", () => {
    mockPathname = "/alice/project-1";
    const view = renderNav();
    expect(
      view.getByRole("link", { name: "New task" }).getAttribute("aria-current"),
    ).toBe("page");
    cleanup();

    mockPathname = "/alice/project-1/work-items";
    const elsewhere = renderNav();
    expect(
      elsewhere
        .getByRole("link", { name: "New task" })
        .getAttribute("aria-current"),
    ).toBeNull();
  });

  for (const pathname of [
    "/alice/project-1/runs",
    "/alice/project-1/runs/exec-1",
    "/alice/project-1/runs/tasks/task-1",
    "/alice/project-1/runs/chats/chat-1",
  ]) {
    test(`marks Runs active on ${pathname}`, () => {
      mockPathname = pathname;

      const view = renderNav({ isMember: false });

      expect(
        view.getByRole("link", { name: "Runs" }).getAttribute("aria-current"),
      ).toBe("page");
      expect(
        view
          .getByRole("link", { name: "Work Items" })
          .getAttribute("aria-current"),
      ).toBeNull();
    });
  }

  test("marks Overview active on /tour", () => {
    mockPathname = "/alice/project-1/tour";

    const view = renderNav({ isDemoProject: true });

    expect(
      view.getByRole("link", { name: "Overview" }).getAttribute("aria-current"),
    ).toBe("page");
  });

  test("does not mark Overview active on a sub-route of the project", () => {
    mockPathname = "/alice/project-1/work-items/abc";

    const view = renderNav({ isDemoProject: true });

    expect(
      view.getByRole("link", { name: "Overview" }).getAttribute("aria-current"),
    ).toBeNull();
    expect(
      view
        .getByRole("link", { name: "Work Items" })
        .getAttribute("aria-current"),
    ).toBe("page");
  });

  test("shows the inbox badge count on the Inbox link, work items waiting on the viewer included", async () => {
    mockBadgeCount = 3;

    const view = renderNav();

    const inboxLink = view.getByRole("link", { name: /Inbox/ });
    expect(
      (await within(inboxLink).findByTestId("sidebar-nav-badge")).textContent,
    ).toBe("3");
    expect(summaryCalls).toEqual([projectId]);
  });

  test("hides the inbox badge at 0", async () => {
    const view = renderNav();

    await waitFor(() => {
      expect(summaryCalls).toEqual([projectId]);
    });
    expect(view.queryByTestId("sidebar-nav-badge")).toBeNull();
  });

  test("never reads the inbox summary for a non-member", async () => {
    mockBadgeCount = 3;

    const view = renderNav({ isMember: false });

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(summaryCalls).toEqual([]);
    expect(view.queryByTestId("sidebar-nav-badge")).toBeNull();
  });

  test("shows Recent runs for a member", async () => {
    const view = renderNav();

    expect(view.getByTestId("sidebar-recent")).toBeTruthy();
    await waitFor(() => {
      expect(runsCalls).toEqual([projectId]);
    });
  });

  test("hides Recent runs and never reads them for a non-member", async () => {
    const view = renderNav({ isMember: false });

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(view.queryByTestId("sidebar-recent")).toBeNull();
    expect(runsCalls).toEqual([]);
  });

  test("hides Recent runs in the rail", async () => {
    const view = renderNav({ rail: true });

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(view.queryByTestId("sidebar-recent")).toBeNull();
    expect(runsCalls).toEqual([]);
  });

  test("shows the inbox badge on the icon in the rail", async () => {
    mockBadgeCount = 4;

    const view = renderNav({ rail: true });

    const inboxLink = view.getByRole("link", { name: "Inbox" });
    expect(within(inboxLink).queryByText("Inbox")).toBeNull();
    expect(
      (await within(inboxLink).findByTestId("sidebar-nav-badge")).textContent,
    ).toBe("4");
  });
});

describe("ProjectSidebarFooter", () => {
  beforeEach(() => {
    installDom({ url: "https://app.scarn.io/", pretendToBeVisual: true });
    mockPathname = "/alice/project-1/settings/members";
  });

  afterEach(() => {
    cleanup();
  });

  test("links Settings and marks it active on its sub-routes", () => {
    const view = render(
      <ProjectSidebarFooter username="alice" projectSlug="project-1" />,
    );

    const settings = view.getByRole("link", { name: "Settings" });
    expect(settings.getAttribute("href")).toBe("/alice/project-1/settings");
    expect(settings.getAttribute("aria-current")).toBe("page");
  });
});
