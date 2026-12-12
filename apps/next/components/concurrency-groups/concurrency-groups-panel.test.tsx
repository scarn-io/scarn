/**
 * The concurrency groups list: every kind, with scope, limit, what uses each
 * group and its live and waiting counts.
 */
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import type { ConcurrencyGroupContract } from "@scarn/core/pipeline-definitions/concurrency-group/contracts/concurrency-group-contracts";
import { installDom } from "@/tests/support/install-dom";

installDom();

const projectId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa900");
const scheduleId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa950");

const buildGroup = (
  overrides: Partial<ConcurrencyGroupContract>,
): ConcurrencyGroupContract => ({
  id: parseUuidV7("019e9a92-b432-73e8-9341-3519156fa960"),
  projectId,
  kind: "named",
  name: "jira",
  per: "project",
  max: 1,
  waiting: 5,
  description: null,
  liveTasks: 0,
  waitingTasks: 0,
  usedBy: { stepKeys: [], scheduleIds: [], eventRuleIds: [], chatConfigs: [] },
  updatedAt: "2026-10-01T12:00:00.000Z",
  ...overrides,
});

const state = {
  groups: [] as ConcurrencyGroupContract[],
  groupsError: null as unknown,
  kinds: [] as unknown[],
};

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      projects: () => ({
        "concurrency-groups": {
          get: ({ query }: { query: { kind: string } }) => {
            state.kinds.push(query.kind);
            return Promise.resolve(
              state.groupsError === null
                ? { data: state.groups, error: null }
                : { data: null, error: { status: 500, value: {} } },
            );
          },
        },
        automations: {
          get: () =>
            Promise.resolve({
              data: [
                {
                  key: "jira-poll",
                  schedules: [{ id: scheduleId, key: "hourly" }],
                },
              ],
              error: null,
            }),
        },
      }),
    },
  }),
}));

const { cleanup, render, within } = await import("@testing-library/react");
const { ConcurrencyGroupsPanel } = await import("./concurrency-groups-panel");

const cellText = (cell: HTMLElement): string | null => {
  const clone = cell.cloneNode(true) as HTMLElement;
  clone.querySelectorAll("style").forEach((style) => {
    style.remove();
  });
  return clone.textContent;
};

describe("ConcurrencyGroupsPanel", () => {
  beforeEach(() => {
    state.groups = [];
    state.groupsError = null;
    state.kinds = [];
  });

  afterEach(() => {
    cleanup();
  });

  test("renders event-rule groups and named group references", async () => {
    state.groups = [
      buildGroup({
        kind: "event_rule",
        name: "ci",
        usedBy: {
          stepKeys: [],
          scheduleIds: [],
          eventRuleIds: [scheduleId],
          chatConfigs: [],
        },
      }),
    ];
    const view = render(<ConcurrencyGroupsPanel projectId={projectId} />);
    const row = within(
      await view.findByRole("row", { name: "Concurrency group ci" }),
    );
    expect(row.getByText("Event rule")).toBeTruthy();
    expect(row.getByText(scheduleId)).toBeTruthy();
  });

  test("lists every kind with scope, limit, users and counts", async () => {
    state.groups = [
      buildGroup({
        kind: "step",
        id: parseUuidV7("019e9a92-b432-73e8-9341-3519156fa961"),
        name: "implement",
        per: "workItem",
        max: null,
        waiting: null,
        liveTasks: 3,
        usedBy: { stepKeys: ["implement"], scheduleIds: [], eventRuleIds: [], chatConfigs: [] },
      }),
      buildGroup({
        liveTasks: 1,
        waitingTasks: 2,
        description: "One Jira sync at a time",
        usedBy: {
          stepKeys: ["jira-sync-now"],
          scheduleIds: [scheduleId],
          eventRuleIds: [],
          chatConfigs: [],
        },
      }),
    ];
    const view = render(<ConcurrencyGroupsPanel projectId={projectId} />);

    const jira = within(
      await view.findByRole("row", { name: "Concurrency group jira" }),
    );
    const jiraCells = jira.getAllByRole("cell").map(cellText);
    expect(jiraCells).toEqual([
      "jiraOne Jira sync at a time",
      "Named",
      "Project",
      "max 1, waiting 5",
      "jira-sync-now, jira-poll · hourly",
      "1",
      "2",
    ]);

    const step = within(
      view.getByRole("row", { name: "Concurrency group implement" }),
    );
    expect(step.getAllByRole("cell").map(cellText)).toEqual([
      "implement",
      "Step",
      "Per work item",
      "No limit",
      "implement",
      "3",
      "0",
    ]);
    expect(state.kinds).toEqual(["all"]);
  });

  test("says when the project has no concurrency groups", async () => {
    const view = render(<ConcurrencyGroupsPanel projectId={projectId} />);

    expect(await view.findByText("No concurrency groups")).toBeTruthy();
  });

  test("says when the groups can't be read", async () => {
    state.groupsError = {};
    const view = render(<ConcurrencyGroupsPanel projectId={projectId} />);

    expect(
      await view.findByText("Couldn't load concurrency groups."),
    ).toBeTruthy();
  });
});
