/**
 * The Runs list shows one row per Task (decision 27 of
 * `docs/plans/conversations-never-end.md`): a chat and its follow-up are a
 * row each, and each opens its own Task page, which shows the whole
 * conversation.
 */
import { afterEach, describe, expect, mock, test } from "bun:test";
import { withProjectRoute } from "@/components/tasks/tasks-test-support";
import type { ProjectRun } from "./runs-api";
import { buildCounts, buildRun, id, viewerId } from "./runs-list-fixtures";

const state = { runs: [] as ProjectRun[] };

void mock.module("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => "/alice/demo/runs",
  useSearchParams: () => new URLSearchParams("status=all"),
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
                counts: buildCounts(),
              },
              error: null,
            }),
        },
        automations: { get: () => Promise.resolve({ data: [], error: null }) },
      }),
    },
  }),
}));

const { cleanup, render, waitFor, within } =
  await import("@testing-library/react");
const { RunsList } = await import("./runs-list");

const page = () => within(document.body);

const chatTask = (suffix: string, statusLine: string): ProjectRun =>
  buildRun({
    type: "task",
    id: id(suffix),
    href: `runs/tasks/${id(suffix)}`,
    title: "Where do the tests run?",
    whatRan: { kind: "task", name: "Task" },
    workItem: null,
    status: "done",
    statusLine,
    openNodeIds: [],
  });

describe("RunsList: a conversation's Tasks", () => {
  afterEach(() => {
    cleanup();
  });

  test("a chat and its follow-up are a row each, each opening its own Task page", async () => {
    state.runs = [
      chatTask("511", "Docker is too slow there."),
      chatTask("510", "In CI."),
    ];
    render(await withProjectRoute(<RunsList projectId={id("100")} />));
    await waitFor(() => {
      expect(page().getAllByTestId("run-row")).toHaveLength(2);
    });

    const rows = page().getAllByTestId("run-row");
    expect(
      rows.map((row) =>
        within(row)
          .getByRole("link", { name: "Where do the tests run?" })
          .getAttribute("href"),
      ),
    ).toEqual([
      `/alice/demo/runs/tasks/${id("511")}`,
      `/alice/demo/runs/tasks/${id("510")}`,
    ]);
    expect(rows[0]?.textContent).toContain("Docker is too slow there.");
    expect(rows[1]?.textContent).toContain("In CI.");
    expect(
      within(rows[0] as HTMLElement)
        .getByRole("link", { name: "Task" })
        .getAttribute("href"),
    ).toBe("/alice/demo/runs?q=kind:task");
  });
});
