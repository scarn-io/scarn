/**
 * A run's page header reads its Runs-list row: breadcrumb, status pill and
 * outcome, and a caption that shows only what it knows.
 */
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  projectId,
  withProjectRoute,
} from "@/components/tasks/tasks-test-support";
import type { ProjectRun } from "./runs-api";
import { buildRun, id, itemId, viewerId } from "./runs-list-fixtures";

const state = { search: "" };

void mock.module("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => "/alice/demo/runs/tasks/x",
  useSearchParams: () => new URLSearchParams(state.search),
  notFound: () => {
    throw new Error("notFound");
  },
}));

void mock.module("@/app/_lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: { user: { id: viewerId } } }) },
}));

const { cleanup, render, waitFor, within } =
  await import("@testing-library/react");
const { RunHeader, updatedText } = await import("./run-header");
const { rememberRunsQuery } = await import("./runs-back-target");

const parentId = id("701");
const page = () => within(document.body);

const renderHeader = async (
  run: ProjectRun | null,
  extra: {
    stepsSoFar?: number;
    placesAtOnce?: number;
    alsoMatched?: string[];
  } = {},
) =>
  render(
    await withProjectRoute(
      <RunHeader run={run} viewerUserId={viewerId} {...extra} />,
    ),
  );

const caption = () => page().getByTestId("run-header-caption").textContent;
const backLink = () => page().getByRole("link", { name: /^← / });

describe("RunHeader", () => {
  beforeEach(() => {
    state.search = "";
    window.sessionStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  test("breadcrumb names what ran with its kind", async () => {
    await renderHeader(buildRun());
    const crumbs = within(page().getByRole("navigation"));
    expect(crumbs.getByTestId("run-header-what-ran").textContent).toBe(
      "Ship it",
    );
    expect(crumbs.getByTitle("Pipeline run")).toBeTruthy();
  });

  test("the title carries the status pill and the outcome", async () => {
    await renderHeader(
      buildRun({ status: "ended", outcome: "Rejected by review" }),
    );
    expect(page().getByRole("heading").textContent).toBe("Fix the login bug");
    expect(page().getByText("Ended").getAttribute("data-status")).toBe("ended");
    expect(page().getByText("Rejected by review")).toBeTruthy();
  });

  test("no outcome chip without an outcome", async () => {
    await renderHeader(buildRun({ status: "running" }));
    expect(page().getByText("Running")).toBeTruthy();
    expect(page().queryByTitle("What went wrong")).toBeNull();
  });

  test("caption: parent › key, started by you, updated", async () => {
    await renderHeader(
      buildRun({
        workItem: {
          id: itemId,
          platformKey: "GH-12",
          title: "Fix the login bug",
          parent: { id: parentId, platformKey: "GH-1", title: "Auth" },
        },
        updatedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
      }),
    );
    expect(caption()).toBe("GH-1 › GH-12 · started by you · updated 5m ago");
    expect(
      page().getByRole("link", { name: "GH-1" }).getAttribute("href"),
    ).toBe(`/alice/demo/work-items/${parentId}`);
    expect(
      page().getByRole("link", { name: "GH-12" }).getAttribute("href"),
    ).toBe(`/alice/demo/work-items/${itemId}`);
  });

  test("caption names an automation, and leaves out a missing work item", async () => {
    await renderHeader(
      buildRun({
        type: "task",
        whatRan: { kind: "task", name: "Task" },
        workItem: null,
        startedBy: {
          kind: "automation",
          automationId: id("650"),
          key: "triage",
          title: "Triage new issues",
        },
      }),
    );
    expect(caption()).toBe("started by Triage new issues · updated just now");
  });

  test("caption links a scheduled Task's schedule and names who ran it now", async () => {
    const scheduleId = id("651");
    const scheduled = (user: ProjectRun["startedBy"] | null) =>
      buildRun({
        type: "task",
        whatRan: { kind: "task", name: "Task" },
        workItem: null,
        startedBy: {
          kind: "schedule",
          automationId: id("650"),
          key: "poller",
          title: null,
          schedule: { id: scheduleId, key: "hourly", removed: false },
          user:
            user?.kind === "user"
              ? { userId: user.userId, username: user.username }
              : null,
        },
      });

    await renderHeader(scheduled(null));
    expect(caption()).toBe("poller · hourly · updated just now");
    expect(
      page()
        .getByRole("link", { name: "poller · hourly" })
        .getAttribute("href"),
    ).toBe(`/alice/demo/runs?status=all&schedule=${scheduleId}`);
    cleanup();

    await renderHeader(
      scheduled({ kind: "user", userId: viewerId, username: "alice" }),
    );
    expect(caption()).toBe(
      "poller · hourly · run now by you · updated just now",
    );
  });

  test("pipeline parts show only when given", async () => {
    await renderHeader(buildRun({ workItem: null }), {
      stepsSoFar: 4,
      placesAtOnce: 2,
    });
    expect(caption()).toBe(
      "4 steps so far · in 2 places at once · started by you · updated just now",
    );
    cleanup();
    await renderHeader(buildRun({ workItem: null }), {
      stepsSoFar: 1,
      placesAtOnce: 1,
    });
    expect(caption()).toBe("1 step so far · started by you · updated just now");
  });

  test("a Slack-started run names the sender and channel, linking to the thread", async () => {
    const slackRun = buildRun({
      workItem: null,
      startedBy: {
        kind: "integration",
        integrationId: id("660"),
        provider: "slack",
        slack: {
          senderName: "Ann",
          channelId: "C0SUPPORT",
          channelName: "support",
          permalink: "https://app.slack.com/client/T0/C0SUPPORT/thread/x",
        },
      },
    });
    await renderHeader(slackRun, {
      alsoMatched: ["helper/mention", "triage/ask"],
    });
    expect(caption()).toBe(
      "started by Ann in #support on Slack · also matched helper/mention, triage/ask · updated just now",
    );
    expect(
      page()
        .getByRole("link", { name: "Ann in #support on Slack" })
        .getAttribute("href"),
    ).toBe("https://app.slack.com/client/T0/C0SUPPORT/thread/x");
    expect(
      page().getByRole("link", { name: "helper/mention" }).getAttribute("href"),
    ).toBe("/alice/demo/pipelines");
    cleanup();

    await renderHeader(slackRun, { alsoMatched: [] });
    expect(page().queryByTestId("run-also-matched")).toBeNull();
  });

  test("back goes to the Runs list with its last query", async () => {
    await renderHeader(buildRun());
    expect(backLink().getAttribute("href")).toBe("/alice/demo/runs");
    cleanup();
    rememberRunsQuery(projectId, "status=finished&q=login");
    await renderHeader(buildRun());
    await waitFor(() => {
      expect(backLink().getAttribute("href")).toBe(
        "/alice/demo/runs?status=finished&q=login",
      );
    });
  });

  test("an explicit from wins over the last query", async () => {
    rememberRunsQuery(projectId, "status=finished");
    state.search = `from=work-item:${itemId}`;
    await renderHeader(buildRun());
    expect(backLink().getAttribute("href")).toBe(
      `/alice/demo/work-items/${itemId}`,
    );
    expect(backLink().textContent).toBe("← Work item");
  });

  test("an unrecognised from falls back to the Runs list", async () => {
    state.search = "from=somewhere";
    await renderHeader(buildRun());
    expect(backLink().getAttribute("href")).toBe("/alice/demo/runs");
  });

  test("while loading, only the back crumb shows", async () => {
    await renderHeader(null);
    expect(backLink()).toBeTruthy();
    expect(page().queryByRole("heading")).toBeNull();
  });

  test("updatedText", () => {
    const now = Date.parse("2026-06-24T12:00:00Z");
    expect(updatedText("2026-06-24T11:59:30Z", now)).toBe("updated just now");
    expect(updatedText("2026-06-24T09:00:00Z", now)).toBe("updated 3h ago");
    expect(updatedText("2026-05-01T12:00:00Z", now)).toBe("updated May 1");
  });
});
