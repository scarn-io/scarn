/**
 * A Runs row: the row link under its filter links (What ran, outcome, work
 * item key, starter), each adding its qualifier to the query by name.
 */
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import { withProjectRoute } from "@/components/tasks/tasks-test-support";
import type { ProjectRunStatus } from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-contracts";
import type { ProjectRun } from "./runs-api";

const { cleanup, render, within } = await import("@testing-library/react");
const { RunRow } = await import("./run-row");
const { runsNavHref } = await import("./runs-params");
const { RUN_STATUS_LABEL } = await import("./run-status");
const { agoText, compactAge, runStatusText } = await import("./run-row-parts");

const id = (suffix: string) =>
  parseUuidV7(`019e9a92-b432-73e8-9341-3519156fa${suffix}`);
const viewerId = id("900");
const itemId = id("700");
const parentId = id("701");
const runId = id("500");

const buildRun = (overrides: Partial<ProjectRun> = {}): ProjectRun => ({
  type: "pipeline",
  id: runId,
  href: `runs/${runId}`,
  title: "Fix the login bug",
  whatRan: { kind: "pipeline", id: id("600"), name: "Ship it" },
  workItem: {
    id: itemId,
    platformKey: "GH-12",
    title: "Fix the login bug",
    parent: null,
  },
  status: "running",
  statusLine: "running implement",
  outcome: null,
  openNodeIds: ["implement"],
  waitingOnYou: false,
  waitingOn: [],
  startedBy: { kind: "user", userId: viewerId, username: "alice" },
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  ...overrides,
});

const hrefOf = (query: string) => runsNavHref("/alice/demo/runs", { q: query });

const renderRow = async (
  run: ProjectRun,
  query = "is:in-progress",
  viewerUserId: string | null = viewerId,
) =>
  render(
    await withProjectRoute(
      <RunRow
        run={run}
        viewerUserId={viewerUserId}
        query={query}
        hrefOf={hrefOf}
      />,
    ),
  );

/** The `q` a link's href carries. */
const qOf = (link: Element): string | null =>
  new URL(link.getAttribute("href") ?? "", "http://localhost").searchParams.get(
    "q",
  );

/** Every CSS rule emotion wrote for `element`'s generated class. */
const cssFor = (element: Element): string => {
  const className = [...element.classList].find((name) =>
    /^css-[\w-]+$/.test(name),
  );
  if (!className) return "";
  return [...document.styleSheets]
    .flatMap((sheet) => [...sheet.cssRules])
    .map((rule) => rule.cssText.replace(/\s*([:;{}])\s*/g, "$1"))
    .filter((text) => text.includes(`.${className}`))
    .join("\n");
};

describe("RunRow", () => {
  beforeAll(() => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: false,
    });
  });

  afterEach(() => {
    cleanup();
  });

  test("the whole row links to the run, under its filter links", async () => {
    const view = await renderRow(buildRun());
    const row = view.getByTestId("run-row");
    const title = within(row).getByRole("link", { name: "Fix the login bug" });
    expect(title.getAttribute("href")).toBe(`/alice/demo/runs/${runId}`);
    expect(cssFor(title)).toContain("position:absolute");
    for (const link of row.querySelectorAll("a[data-filter]")) {
      expect(cssFor(link)).toContain("z-index:1");
    }
    expect(row.querySelectorAll("a[data-filter]").length).toBe(3);
  });

  test("the What ran pill adds its pipeline, step or kind to the query", async () => {
    const pipeline = await renderRow(buildRun(), "is:finished");
    expect(qOf(pipeline.getByRole("link", { name: "Ship it" }))).toBe(
      'is:finished pipeline:"Ship it"',
    );
    cleanup();

    const named = await renderRow(
      buildRun({
        whatRan: { kind: "pipeline", id: id("600"), name: "Ship it now" },
      }),
      'pipeline:"Other one"',
    );
    expect(qOf(named.getByRole("link", { name: "Ship it now" }))).toBe(
      'pipeline:"Other one","Ship it now"',
    );
    cleanup();

    const step = await renderRow(
      buildRun({
        type: "step",
        whatRan: { kind: "step", id: id("601"), name: "Lint" },
      }),
      "",
    );
    expect(step.getByRole("link", { name: "Lint" }).getAttribute("href")).toBe(
      "/alice/demo/runs?q=step:Lint",
    );
    cleanup();

    const task = await renderRow(
      buildRun({
        type: "task",
        href: `runs/tasks/${runId}`,
        whatRan: { kind: "task", name: "Task" },
        workItem: null,
      }),
      "",
    );
    expect(task.getByRole("link", { name: "Task" }).getAttribute("href")).toBe(
      "/alice/demo/runs?q=kind:task",
    );
  });

  test("a value already in the query leaves it as it is", async () => {
    const view = await renderRow(buildRun(), 'pipeline:"ship it" by:@me');
    expect(qOf(view.getByRole("link", { name: "Ship it" }))).toBe(
      'pipeline:"ship it" by:@me',
    );
  });

  test("the meta line reads key · started … by you, each a filter", async () => {
    const view = await renderRow(buildRun(), "");
    const meta = view.getByTestId("run-row-meta");
    expect(meta.textContent).toBe("GH-12 · started now by you");
    expect(
      within(meta).getByRole("link", { name: "GH-12" }).getAttribute("href"),
    ).toBe("/alice/demo/runs?q=item:GH-12");
    expect(
      within(meta).getByRole("link", { name: "you" }).getAttribute("href"),
    ).toBe("/alice/demo/runs?q=by:@me");
  });

  test("a child item shows its parent's key, both filters", async () => {
    const view = await renderRow(
      buildRun({
        workItem: {
          id: itemId,
          platformKey: "GH-13",
          title: "Child",
          parent: { id: parentId, platformKey: "GH-1", title: "Epic" },
        },
      }),
      "",
    );
    const meta = view.getByTestId("run-row-meta");
    expect(meta.textContent).toContain("GH-13 in GH-1");
    expect(
      within(meta).getByRole("link", { name: "GH-1" }).getAttribute("href"),
    ).toBe("/alice/demo/runs?q=item:GH-1");
  });

  test("automations and other people filter by their names", async () => {
    const automated = await renderRow(
      buildRun({
        startedBy: {
          kind: "automation",
          automationId: id("800"),
          key: "nightly",
          title: "Nightly triage",
        },
      }),
      "",
    );
    expect(qOf(automated.getByRole("link", { name: "Nightly triage" }))).toBe(
      'by:"Nightly triage"',
    );
    cleanup();

    const guest = await renderRow(buildRun(), "", null);
    expect(
      guest.getByRole("link", { name: "alice" }).getAttribute("href"),
    ).toBe("/alice/demo/runs?q=by:alice");
  });

  test("an integration-started run names its provider, unlinked", async () => {
    const view = await renderRow(
      buildRun({
        startedBy: {
          kind: "integration",
          integrationId: id("802"),
          provider: "slack",
        },
      }),
    );
    const starter = view
      .getByTestId("run-row-meta")
      .querySelector('[data-started-by="integration"]');
    expect(starter?.textContent).toBe("Slack");
    expect(starter?.closest("a")).toBeNull();
  });

  test("a Task without a work item opens its Task page", async () => {
    const view = await renderRow(
      buildRun({
        type: "task",
        href: `runs/tasks/${runId}`,
        whatRan: { kind: "task", name: "Task" },
        workItem: null,
      }),
    );
    expect(
      view
        .getByRole("link", { name: "Fix the login bug" })
        .getAttribute("href"),
    ).toBe(`/alice/demo/runs/tasks/${runId}`);
    expect(view.getByTestId("run-row-meta").textContent).toBe(
      "started now by you",
    );
  });

  test("a scheduled Task shows its schedule, linked to its history", async () => {
    const scheduleId = id("801");
    const scheduled = (user: { userId: string; username: string } | null) =>
      buildRun({
        type: "task",
        href: `runs/tasks/${runId}`,
        whatRan: { kind: "task", name: "Task" },
        workItem: null,
        startedBy: {
          kind: "schedule",
          automationId: id("800"),
          key: "poller",
          title: "Poller",
          schedule: { id: scheduleId, key: "hourly", removed: true },
          user: user && { ...user, userId: parseUuidV7(user.userId) },
        },
      });

    const ticked = await renderRow(scheduled(null), "");
    const meta = ticked.getByTestId("run-row-meta");
    expect(
      within(meta)
        .getByRole("link", { name: "Poller · hourly" })
        .getAttribute("href"),
    ).toBe(`/alice/demo/runs?q=schedule:${scheduleId}`);
    expect(within(meta).getByTestId("schedule-removed")).toBeTruthy();
    expect(
      within(meta)
        .getByRole("link", { name: "its schedule" })
        .getAttribute("href"),
    ).toBe("/alice/demo/runs?q=by:scheduled");
    cleanup();

    const ranNow = await renderRow(
      scheduled({ userId: id("901"), username: "bob" }),
      "",
    );
    expect(
      ranNow.getByRole("link", { name: "bob (Run now)" }).getAttribute("href"),
    ).toBe("/alice/demo/runs?q=by:bob");
  });

  test("the outcome pill adds outcome: to the query", async () => {
    const view = await renderRow(
      buildRun({ status: "failed", outcome: "E_TIMEOUT" }),
      "is:finished",
    );
    expect(
      view.getByRole("link", { name: "E_TIMEOUT" }).getAttribute("href"),
    ).toBe("/alice/demo/runs?q=is:finished+outcome:E_TIMEOUT");
  });

  test("status mark is filled for needs-you, failed and ended only; outcome shows", async () => {
    const view = await renderRow(
      buildRun({
        status: "ended",
        outcome: "rejected",
        statusLine: "Rejected",
      }),
    );
    const mark = view.getByRole("img", { name: "Ended" });
    expect(mark.getAttribute("data-loud")).toBe("true");
    expect(view.getByText("rejected")).toBeTruthy();
    cleanup();

    const waiting = await renderRow(buildRun({ status: "waiting" }));
    expect(
      waiting.getByRole("img", { name: "Waiting" }).getAttribute("data-loud"),
    ).toBe("false");
  });

  test("each status renders a 16px icon under its label", async () => {
    for (const status of Object.keys(RUN_STATUS_LABEL) as ProjectRunStatus[]) {
      const view = await renderRow(buildRun({ status }));
      const mark = view.getByRole("img", { name: RUN_STATUS_LABEL[status] });
      expect(mark.getAttribute("data-status")).toBe(status);
      expect(mark.querySelector("svg")).not.toBeNull();
      expect(cssFor(mark)).toContain("width:16px");
      cleanup();
    }
  });

  test("running spins an amber ring; queued and waiting use the hourglass and person", async () => {
    const running = await renderRow(buildRun({ status: "running" }));
    const ring = within(
      running.getByRole("img", { name: "Running" }),
    ).getByRole("progressbar");
    expect(ring.classList.contains("MuiCircularProgress-indeterminate")).toBe(
      true,
    );
    expect(ring.classList.contains("MuiCircularProgress-colorWarning")).toBe(
      true,
    );
    cleanup();

    const queued = await renderRow(buildRun({ status: "queued" }));
    expect(queued.getByTestId("HourglassEmptyIcon")).toBeTruthy();
    expect(queued.queryByRole("progressbar")).toBeNull();
    cleanup();

    const waiting = await renderRow(buildRun({ status: "waiting" }));
    expect(waiting.getByTestId("PersonOutlineIcon")).toBeTruthy();
  });

  test("under reduced motion running is a still three-quarter ring", async () => {
    const original = Object.getOwnPropertyDescriptor(window, "matchMedia");
    window.matchMedia = (query: string) =>
      ({
        matches: query === "(prefers-reduced-motion: reduce)",
        media: query,
        onchange: null,
        addEventListener() {},
        addListener() {},
        removeEventListener() {},
        removeListener() {},
        dispatchEvent: () => false,
      }) as MediaQueryList;
    try {
      const view = await renderRow(buildRun({ status: "running" }));
      const ring = view.getByRole("progressbar");
      expect(ring.classList.contains("MuiCircularProgress-determinate")).toBe(
        true,
      );
      expect(ring.getAttribute("aria-valuenow")).toBe("75");
    } finally {
      if (original) Object.defineProperty(window, "matchMedia", original);
    }
  });
});

describe("runStatusText", () => {
  test("names who a run waits on", () => {
    const run = buildRun({
      status: "waiting",
      statusLine: "Waiting for a reply at review",
      waitingOn: [{ userId: id("901"), username: "bob" }],
    });
    expect(runStatusText(run)).toBe("Waiting on bob");
    expect(
      runStatusText({ ...run, statusLine: "Which database should I use?" }),
    ).toBe("Waiting on bob · Which database should I use?");
  });
});

describe("compactAge", () => {
  test("is short, then a date", () => {
    const now = Date.parse("2026-11-12T12:00:00Z");
    expect(compactAge("2026-11-12T11:59:30Z", now)).toBe("now");
    expect(compactAge("2026-11-12T11:55:00Z", now)).toBe("5m");
    expect(compactAge("2026-11-12T09:00:00Z", now)).toBe("3h");
    expect(compactAge("2026-11-10T12:00:00Z", now)).toBe("2d");
    expect(compactAge("2026-10-01T12:00:00Z", now)).toBe("Oct 1");
    expect(agoText("2026-11-12T09:00:00Z", now)).toBe("3h ago");
    expect(agoText("2026-11-12T11:59:30Z", now)).toBe("now");
    expect(agoText("2026-10-01T12:00:00Z", now)).toBe("Oct 1");
  });
});
