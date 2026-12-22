import { afterEach, beforeEach, expect, test } from "bun:test";
import type { IssueTrackerProjectIntegrationContract } from "@scarn/api/frontend-contracts";
import { issueBase, id } from "./integration-capability.fixtures";
import {
  cleanup,
  dialog,
  fireEvent,
  reset,
  show,
  state,
} from "./integration-parity-test-support";
import { poller } from "@/components/pipelines/pipeline-page-tabs-fixtures";

beforeEach(reset);
afterEach(cleanup);
const jira: IssueTrackerProjectIntegrationContract = {
  ...issueBase,
  kind: "jira",
  platform: "jira",
  externalScope: {
    baseUrl: "https://acme.atlassian.net",
    projectKeys: ["PROJ"],
  },
};
const github: IssueTrackerProjectIntegrationContract = {
  ...issueBase,
  kind: "github_token",
  platform: "github",
  externalScope: { repos: [{ id: 1, fullName: "acme/widgets" }] },
};
for (const [service, integration, body] of [
  ["jira", jira, { email: "jira-user@acme.test", apiKey: "test-jira-api-key" }],
  ["github", github, { token: "test-github-token" }],
] as const) {
  test(`${service} pasted credentials reach sync unchanged inside the real dialog`, async () => {
    const view = show(service, { integrations: [integration] });
    fireEvent.click(dialog(view).getByRole("button", { name: "Sync now" }));
    expect(
      dialog(view).getByRole("region", { name: `${service} credentials` }),
    ).toBeTruthy();
    expect(state.calls).toEqual([]);
    fireEvent.click(
      dialog(view).getByRole("button", { name: "Use pasted credential" }),
    );
    await dialog(view).findByText("Synced 2 work items.");
    expect(state.calls).toEqual([{ action: "sync", id, body }]);
    expect(state.refreshes).toBe(1);
  });
  test(`${service} credential cancellation makes zero mutations or refreshes`, () => {
    const view = show(service, { integrations: [integration] });
    fireEvent.click(dialog(view).getByRole("button", { name: "Sync now" }));
    fireEvent.click(
      dialog(view).getByRole("button", { name: "Cancel credentials" }),
    );
    expect(
      dialog(view).queryByRole("region", { name: `${service} credentials` }),
    ).toBeNull();
    expect(dialog(view).getByRole("button", { name: "Sync now" })).toBeTruthy();
    expect(state.calls).toEqual([]);
    expect(state.refreshes).toBe(0);
  });
}
test("scheduled importer shows last run and failure streak instead of setup guidance", () => {
  const importer = {
    ...poller,
    title: "Issue import",
    latestVersion: {
      id: poller.id,
      version: 1,
      schemaVersion: 1,
      contentHash: "hash",
      origin: "push" as const,
      createdByUserId: null,
      gitCommit: null,
      gitBranch: null,
      publishedAt: "2026-11-01T12:00:00.000Z",
      document: {
        kind: "automation" as const,
        schemaVersion: 1 as const,
        key: poller.key,
        scope: "project" as const,
        rules: [
          {
            key: "hourly",
            event: "schedule" as const,
            cron: "0 * * * *",
            next: { routes: [{ kind: "step" as const, to: "import-jira" }] },
          },
        ],
      },
    },
  };
  const view = show("jira", {
    integrations: [jira],
    automations: [importer],
    stepGrants: new Map([
      [
        "import-jira",
        [
          {
            resource: "workItem",
            action: "update",
            scope: "project",
            keyPrefix: "PROJ-",
          },
        ],
      ],
    ]),
  });
  expect(
    dialog(view).getByTestId("integration-import-schedule").textContent,
  ).toMatch(/^Imported by Issue import · last run .+Failed/);
  expect(dialog(view).getByText("3 failures in a row")).toBeTruthy();
  expect(dialog(view).queryByText(/To import on a schedule/)).toBeNull();
});
for (const permissions of [
  ["secrets:write"],
  ["integrations:write", "secrets:write"],
]) {
  test(`without settings:write integrations remain read-only (${permissions.join(",")})`, () => {
    const view = show("jira", { integrations: [jira] }, permissions);
    expect(dialog(view).getByText("https://acme.atlassian.net")).toBeTruthy();
    expect(
      dialog(view).queryByRole("button", { name: /Sync|Disconnect|Connect/ }),
    ).toBeNull();
    expect(state.calls).toEqual([]);
  });
}
