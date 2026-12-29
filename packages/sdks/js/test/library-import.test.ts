import { GRANT } from "../src/brands";
import { describe, expect, test } from "bun:test";
import { defineAutomation } from "../src/automations";
import { Env } from "../src/steps";
import {
  createFakeConnectorClients,
  createFakeWorkItems,
} from "../src/testing";
import { findCodeStepInModule } from "../src/push/code-step-lookup";
import { githubIssueImport, type GitHubIssue } from "../src/library/github";
import { githubImportFn } from "../src/library/github/github-issue-import";
import type { GitHubImportOptions } from "../src/library/github/import-loop";
import { githubServerFor } from "../src/library/github/mcp-adapter";
import { jiraIssueImport, type JiraIssue } from "../src/library/jira";
import { jiraImportFn } from "../src/library/jira/jira-issue-import";
import type { JiraImportOptions } from "../src/library/jira/import-loop";
import { atlassianServerFor } from "../src/library/jira/mcp-adapter";

const now = new Date("2026-11-24T12:00:00.000Z");
const site = "https://acme.atlassian.net";
const githubAuth = {
  type: "apiKey",
  token: Env.secret("GITHUB_TOKEN"),
} as const;

const importGitHub = githubIssueImport({
  key: "import-github",
  repos: ["acme/web", "acme/api"],
  auth: githubAuth,
});
const importJira = jiraIssueImport({
  key: "import-jira",
  site,
  projectKeys: ["ABC", "XYZ"],
});

type ImportStep = typeof importGitHub | typeof importJira;
type ScheduleOptions = Parameters<typeof githubIssueImport.schedule>[1];

function fakeWorkItemsFor(step: ImportStep) {
  const features = step.grants?.map((grant) => ({ [GRANT]: grant })) ?? [];
  return createFakeWorkItems(features as never) as unknown as ReturnType<
    typeof createFakeWorkItems
  > &
    GitHubImportOptions["workItems"] &
    JiraImportOptions["workItems"];
}

const githubIssue: GitHubIssue = {
  number: 7,
  title: "Issue 7",
  body: "Body",
  state: "OPEN",
  user: { login: "alice" },
  labels: [],
  assignees: [],
  comments: 0,
  created_at: "2026-11-24T11:00:00Z",
  updated_at: "2026-11-24T11:00:00Z",
};

const jiraIssue: JiraIssue = {
  id: "ABC-7",
  key: "ABC-7",
  fields: {
    summary: "Summary of ABC-7",
    updated: "2026-11-24T11:00:00.000+0000",
    created: "2026-11-24T11:00:00.000+0000",
    status: { name: "To Do", statusCategory: { key: "new" } },
    labels: [],
  },
};

const providers = [
  {
    provider: "github",
    key: "import-github",
    step: importGitHub,
    withArchiveAlways: () =>
      githubIssueImport({
        key: "import-github",
        repos: ["acme/web"],
        auth: githubAuth,
        logs: { archive: "always" },
      }),
    schedule: (options?: ScheduleOptions) =>
      githubIssueImport.schedule(importGitHub, options),
    runFn: async () => {
      const connectors = createFakeConnectorClients(
        { github: githubServerFor(githubAuth).connector },
        {
          github: {
            listIssues: () => ({
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    issues: [githubIssue],
                    totalCount: 1,
                    pageInfo: { hasNextPage: false, hasPreviousPage: false },
                  }),
                },
              ],
              structuredContent: null,
            }),
          },
        },
      );
      const workItems = fakeWorkItemsFor(importGitHub);
      const fn = githubImportFn({
        repos: ["acme/web"],
        labels: ["github"],
        now: () => now,
      });
      return { result: await fn({}, { connectors, workItems }), workItems };
    },
    expectedResult: {
      upserted: 1,
      repos: [{ repo: "acme/web", seen: 1, upserted: 1 }],
    },
    expectedItem: {
      platformKey: "acme/web#7",
      sourceUpdatedAt: "2026-11-24T11:00:00Z",
    },
  },
  {
    provider: "jira",
    key: "import-jira",
    step: importJira,
    withArchiveAlways: () =>
      jiraIssueImport({
        key: "import-jira",
        site,
        projectKeys: ["ABC"],
        logs: { archive: "always" },
      }),
    schedule: (options?: ScheduleOptions) =>
      jiraIssueImport.schedule(importJira, options),
    runFn: async () => {
      const connectors = createFakeConnectorClients(
        { atlassian: atlassianServerFor({ type: "oauth" }).connector },
        {
          atlassian: {
            searchJiraIssuesUsingJql: () => ({
              content: [],
              structuredContent: {
                data: { issues: [jiraIssue], isLast: true },
              },
            }),
          },
        },
      );
      const workItems = fakeWorkItemsFor(importJira);
      const fn = jiraImportFn({
        site,
        projectKeys: ["ABC"],
        labels: ["jira"],
        now: () => now,
      });
      return { result: await fn({}, { connectors, workItems }), workItems };
    },
    expectedResult: {
      upserted: 1,
      projects: [{ projectKey: "ABC", seen: 1, upserted: 1 }],
    },
    expectedItem: {
      platformKey: "ABC-7",
      sourceUpdatedAt: "2026-11-24T11:00:00.000Z",
    },
  },
];

describe.each(providers)("$provider issue import step", (provider) => {
  test("keeps only failed and manual runs' logs unless told otherwise", () => {
    expect(provider.step.logs).toEqual({ archive: "on-failure" });
    expect("logs" in provider.withArchiveAlways()).toBe(false);
  });

  test("the user's module is where the worker finds its fn", () => {
    expect(
      findCodeStepInModule({ imported: provider.step }, provider.key),
    ).toBe(provider.step.entrypoint?.fn);
  });

  test("its fn runs the import over context.connectors and context.workItems", async () => {
    const { result, workItems } = await provider.runFn();
    expect(result).toEqual(provider.expectedResult);
    expect(workItems.items()[0]).toMatchObject(provider.expectedItem);
  });

  test("schedule returns a rule that starts the step every 5 minutes by default", () => {
    const automation = defineAutomation({
      key: `${provider.provider}-intake`,
      title: "Intake",
      scope: "project",
      rules: [provider.schedule()],
    });
    expect(JSON.stringify(automation)).toContain("*/5 * * * *");
    expect(JSON.stringify(automation)).toContain(provider.key);
  });

  test("schedule takes a cron, timezone and key", () => {
    const rule = provider.schedule({
      cron: "0 * * * *",
      timezone: "Europe/London",
      key: "hourly",
    });
    expect(rule.key).toBe("hourly");
    const text = JSON.stringify(
      defineAutomation({
        key: `${provider.provider}-intake`,
        title: "Intake",
        scope: "project",
        rules: [rule],
      }),
    );
    expect(text).toContain("0 * * * *");
    expect(text).toContain("Europe/London");
  });
});
