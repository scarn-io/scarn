import { GRANT } from "../src/brands";
import { describe, expect, test } from "bun:test";
import {
  Env,
  McpToolError,
  toStepSpec,
  WorkItemsRefusedError,
} from "../src/steps";
import { createFakeWorkItems } from "../src/testing";
import { jiraIssueImport, type JiraIssue } from "../src/library/jira";
import { stepPackageFactory } from "../src/library";
import { stepSpecToUpsertBody } from "../src/steps/step-spec-body";
import {
  JIRA_CURSOR_OVERLAP_MS,
  runJiraIssueImport,
  type JiraImportOptions,
} from "../src/library/jira/import-loop";
import type {
  JiraSearchPage,
  JiraSourceClient,
} from "../src/library/jira/source-client";

const site = "https://acme.atlassian.net";

async function rejection(promise: Promise<object>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Error) return error;
    throw error;
  }
  throw new Error("expected the promise to reject");
}

const now = new Date("2026-11-24T12:00:00.000Z");

const importJira = jiraIssueImport({
  key: "import-jira",
  site,
  projectKeys: ["ABC", "XYZ"],
});
const features = importJira.grants?.map((grant) => ({ [GRANT]: grant })) ?? [];

function issue(key: string, updated: string, labels: string[] = []): JiraIssue {
  return {
    id: key,
    key,
    fields: {
      summary: `Summary of ${key}`,
      updated,
      created: updated,
      status: { name: "To Do", statusCategory: { key: "new" } },
      labels,
    },
  };
}

type Request = Parameters<JiraSourceClient["searchIssuesUpdatedSince"]>[0];

/** A source that serves `pages` one after another, whatever the request. */
function fakeSource(pages: JiraSearchPage[]) {
  const requests: Request[] = [];
  const source: JiraSourceClient = {
    searchIssuesUpdatedSince: (request) => {
      requests.push(request);
      const page = pages[requests.length - 1];
      return Promise.resolve(page ?? { issues: [], next: null });
    },
  };
  return { source, requests };
}

function options(
  source: JiraSourceClient,
  workItems: JiraImportOptions["workItems"],
): JiraImportOptions {
  return {
    source,
    workItems,
    site,
    projectKeys: ["ABC", "XYZ"],
    labels: ["jira"],
    firstSyncHorizonDays: 30,
    now: () => now,
  };
}

const fakeWorkItems = (seed: Parameters<typeof createFakeWorkItems>[1] = {}) =>
  createFakeWorkItems(features as never, seed) as unknown as ReturnType<
    typeof createFakeWorkItems
  > &
    JiraImportOptions["workItems"];

describe("runJiraIssueImport", () => {
  test("first run makes one search per page across every key, from the horizon", async () => {
    const { source, requests } = fakeSource([
      { issues: [issue("ABC-1", "2026-11-20T10:00:00.000Z")], next: "p2" },
      {
        issues: [issue("ABC-2", "2026-11-21T10:00:00.000Z", ["bug"])],
        next: null,
      },
    ]);
    const workItems = fakeWorkItems();
    const result = await runJiraIssueImport(options(source, workItems));

    const since = "2026-10-25T12:00:00.000Z";
    expect(requests).toEqual([
      { projectKeys: ["ABC", "XYZ"], since, cursor: null },
      { projectKeys: ["ABC", "XYZ"], since, cursor: "p2" },
    ]);
    expect(result).toEqual({
      upserted: 2,
      projects: [
        { projectKey: "ABC", seen: 2, upserted: 2 },
        { projectKey: "XYZ", seen: 0, upserted: 0 },
      ],
    });
    expect(workItems.items().map((item) => item.platformKey)).toEqual([
      "ABC-1",
      "ABC-2",
    ]);
    expect(workItems.items()[1]).toMatchObject({
      platform: "jira",
      labels: ["jira"],
      url: "https://acme.atlassian.net/browse/ABC-2",
      fields: { jiraLabels: ["bug"] },
    });
  });

  test("a later run searches from the earliest key's cursor and skips what each key already has", async () => {
    const workItems = fakeWorkItems({
      items: [
        {
          platform: "jira",
          platformKey: "ABC-1",
          title: "Old",
          description: "Old",
          sourceUpdatedAt: "2026-11-24T11:00:00.000Z",
        },
        {
          platform: "jira",
          platformKey: "XYZ-9",
          title: "Old",
          description: "Old",
          sourceUpdatedAt: "2026-11-23T08:00:00.000Z",
        },
      ],
    });
    const { source, requests } = fakeSource([
      {
        issues: [
          // Inside XYZ's window but before ABC's: ABC already has it.
          issue("ABC-0", "2026-11-23T09:00:00.000Z"),
          issue("XYZ-9", "2026-11-23T09:30:00.000Z"),
          issue("ABC-1", "2026-11-24T11:00:00.000Z"),
          issue("ABC-1x", "2026-11-24T11:30:00.000Z"),
        ],
        next: null,
      },
    ]);
    const result = await runJiraIssueImport(options(source, workItems));
    expect(requests.map((r) => r.since)).toEqual([
      new Date(
        Date.parse("2026-11-23T08:00:00.000Z") - JIRA_CURSOR_OVERLAP_MS,
      ).toISOString(),
    ]);
    // The overlap re-reads ABC-1, which isn't newer, so only ABC-1x counts.
    expect(result).toEqual({
      upserted: 2,
      projects: [
        { projectKey: "ABC", seen: 2, upserted: 1 },
        { projectKey: "XYZ", seen: 1, upserted: 1 },
      ],
    });
    expect(workItems.items().map((item) => item.platformKey)).not.toContain(
      "ABC-0",
    );
  });

  test("routes each issue on a shared page to its own key", async () => {
    const { source } = fakeSource([
      {
        issues: [
          issue("XYZ-1", "2026-11-20T10:00:00.000Z"),
          issue("ABC-1", "2026-11-20T11:00:00.000Z"),
          issue("XYZ-2", "2026-11-20T12:00:00.000Z"),
        ],
        next: null,
      },
    ]);
    const workItems = fakeWorkItems();
    const result = await runJiraIssueImport(options(source, workItems));
    expect(result).toEqual({
      upserted: 3,
      projects: [
        { projectKey: "ABC", seen: 1, upserted: 1 },
        { projectKey: "XYZ", seen: 2, upserted: 2 },
      ],
    });
    expect(workItems.items().map((item) => item.platformKey)).toEqual([
      "XYZ-1",
      "ABC-1",
      "XYZ-2",
    ]);
  });

  test("an issue under none of the keys (moved to another project) is dropped", async () => {
    const { source } = fakeSource([
      {
        issues: [
          issue("OLD-3", "2026-11-24T11:00:00.000Z"),
          issue("ABCD-1", "2026-11-24T11:01:00.000Z"),
        ],
        next: null,
      },
    ]);
    const workItems = fakeWorkItems();
    const result = await runJiraIssueImport(options(source, workItems));
    expect(result).toEqual({
      upserted: 0,
      projects: [
        { projectKey: "ABC", seen: 0, upserted: 0 },
        { projectKey: "XYZ", seen: 0, upserted: 0 },
      ],
    });
    expect(workItems.items()).toEqual([]);
  });

  test("a failing page keeps earlier pages, and the next run resumes before what it missed", async () => {
    let calls = 0;
    const source: JiraSourceClient = {
      searchIssuesUpdatedSince: () => {
        calls += 1;
        if (calls === 1) {
          return Promise.resolve({
            issues: [
              issue("ABC-1", "2026-11-20T10:00:00.000Z"),
              issue("XYZ-1", "2026-11-20T11:00:00.000Z"),
            ],
            next: "p2",
          });
        }
        return Promise.reject(new McpToolError("Jira is down", []));
      },
    };
    const workItems = fakeWorkItems();
    expect(
      await rejection(runJiraIssueImport(options(source, workItems))),
    ).toBeInstanceOf(McpToolError);
    expect(workItems.items().map((item) => item.platformKey)).toEqual([
      "ABC-1",
      "XYZ-1",
    ]);

    // Every unsaved issue was on a later page, so newer than both cursors.
    const retry = fakeSource([]);
    await runJiraIssueImport(options(retry.source, workItems));
    expect(retry.requests.map((r) => r.since)).toEqual([
      new Date(
        Date.parse("2026-11-20T10:00:00.000Z") - JIRA_CURSOR_OVERLAP_MS,
      ).toISOString(),
    ]);
  });

  test("a refused upsert fails the run", async () => {
    const { source } = fakeSource([
      { issues: [issue("ABC-1", "2026-11-20T10:00:00.000Z")], next: null },
    ]);
    const workItems = fakeWorkItems();
    expect(
      await rejection(
        runJiraIssueImport({
          ...options(source, workItems),
          labels: ["other"],
        }),
      ),
    ).toBeInstanceOf(WorkItemsRefusedError);
    expect(workItems.items()).toEqual([]);
  });

  test("an issue with no updated time fails", async () => {
    const broken = issue("ABC-1", "");
    const { source } = fakeSource([{ issues: [broken], next: null }]);
    expect(
      (await rejection(runJiraIssueImport(options(source, fakeWorkItems()))))
        .message,
    ).toMatch(/ABC-1 has no updated time/);
  });
});

describe("jiraIssueImport", () => {
  test("tags its step with the factory and options that made it, outside the spec", () => {
    expect(stepPackageFactory(importJira)).toEqual({
      package: "@scarn/sdk",
      module: "library/jira",
      factory: "jiraIssueImport",
      options: { key: "import-jira", site, projectKeys: ["ABC", "XYZ"] },
    });
    expect(toStepSpec(importJira)).not.toHaveProperty("packageFactory");
  });

  test("grants read, and create and update per project key, under its label", () => {
    expect(toStepSpec(importJira)).toMatchObject({
      key: "import-jira",
      kind: "code",
      name: "Import Jira issues (ABC, XYZ)",
      grants: [
        { action: "read", scope: "project" },
        {
          action: "create",
          scope: "project",
          keyPrefix: "ABC-",
          labels: ["jira"],
        },
        {
          action: "update",
          scope: "project",
          keyPrefix: "ABC-",
          labels: ["jira"],
        },
        {
          action: "create",
          scope: "project",
          keyPrefix: "XYZ-",
          labels: ["jira"],
        },
        {
          action: "update",
          scope: "project",
          keyPrefix: "XYZ-",
          labels: ["jira"],
        },
      ],
    });
  });

  test.each([
    [{ projectKeys: ["abc"] }, /project key "abc"/],
    [{ projectKeys: ["ABC", "ABC"] }, /more than once/],
    [{ site: "acme.atlassian.net" }, /is not a URL/],
    [{ site: "http://acme.atlassian.net" }, /https/],
    [{ firstSyncHorizonDays: 0 }, /firstSyncHorizonDays/],
  ])("rejects %p", (patch, message) => {
    expect(() =>
      jiraIssueImport({
        key: "import-jira",
        site,
        projectKeys: ["ABC"],
        ...(patch as object),
      }),
    ).toThrow(message);
  });
});

describe("jiraIssueImport from stored (JSON) options", () => {
  const branded = {
    key: "import-jira",
    site,
    projectKeys: ["ABC"] as const,
    auth: {
      type: "apiKey" as const,
      email: Env.inherit({ from: "JIRA_USER" }),
      token: Env.secret("JIRA_TOKEN"),
    },
  };

  test("rebuilds the same step as the branded Env refs", () => {
    const revived = jiraIssueImport(
      JSON.parse(JSON.stringify(branded)) as typeof branded,
    );
    expect(stepSpecToUpsertBody(toStepSpec(revived))).toEqual(
      stepSpecToUpsertBody(toStepSpec(jiraIssueImport(branded))),
    );
  });

  test("its package factory options rebuild the same step", () => {
    const step = jiraIssueImport(branded);
    const stored = JSON.parse(
      JSON.stringify(stepPackageFactory(step)?.options),
    ) as typeof branded;
    expect(stepSpecToUpsertBody(toStepSpec(jiraIssueImport(stored)))).toEqual(
      stepSpecToUpsertBody(toStepSpec(step)),
    );
  });
});
