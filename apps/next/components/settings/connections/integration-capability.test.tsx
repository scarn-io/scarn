import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import {
  cleanup,
  fireEvent,
  render,
  waitFor,
  within,
} from "@testing-library/react";
import type { IssueTrackerProjectIntegrationContract } from "@scarn/api/frontend-contracts";
import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { installDom } from "@/tests/support/install-dom";
import type { Capability, ConnectionTarget } from "./connection-types";
import type { IntegrationCredentialChoice } from "@scarn/core/secrets/secret/contracts/secret-contracts";
import type { UpdateSlackIntegrationBody } from "@scarn/core/integrations/project-integration/contracts/slack-integration-contracts";
import {
  github,
  slack,
  projectId,
  id,
  issueBase,
} from "./integration-capability.fixtures";

installDom();
type ApiResult = { data: unknown; error: unknown };
type IntegrationId = { integrationId: string };
const calls: { action: string; id: string; body?: unknown }[] = [];
let refreshes = 0;
let result: ApiResult;
let channelsResult: ApiResult;
let patchResult: ApiResult;
let detailResult: ApiResult;

void mock.module("next/navigation", () => ({
  useRouter: () => ({
    refresh: () => {
      refreshes++;
    },
  }),
  usePathname: () => "/tester/demo/settings",
  useSearchParams: () => new URLSearchParams(),
}));
void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      projects: () => {
        const integrations = ({ integrationId: id }: IntegrationId) => ({
          sync: {
            post: (body?: IntegrationCredentialChoice) => {
              calls.push({ action: "sync", id, body });
              return Promise.resolve(result);
            },
          },
          delete: () => {
            calls.push({ action: "delete", id });
            return Promise.resolve(result);
          },
          slack: {
            get: () => Promise.resolve(detailResult),
            patch: (body: UpdateSlackIntegrationBody) => {
              calls.push({ action: "patch", id, body });
              return Promise.resolve(patchResult);
            },
          },
        });
        integrations.slack = {
          channels: { get: () => Promise.resolve(channelsResult) },
        };
        return { integrations };
      },
    },
  }),
}));
void mock.module(
  "@/components/integrations/integration-credential-dialog",
  () => ({
    IntegrationCredentialDialog: (props: {
      platform: string;
      onConfirm: (choice: { token: string } | { secretId: string }) => void;
      onClose: () => void;
    }) => (
      <section aria-label={`${props.platform} credentials`}>
        <button
          onClick={() => {
            props.onConfirm({ token: "pasted" });
          }}
        >
          Use token
        </button>
        <button
          onClick={() => {
            props.onConfirm({ secretId: "saved" });
          }}
        >
          Use saved
        </button>
        <button onClick={props.onClose}>Cancel credentials</button>
      </section>
    ),
  }),
);
const { IntegrationCapabilityDetails } =
  await import("./integration-capability");
const { ProjectRouteProvider } =
  await import("@/components/project-route-context");
const capability = (targets: ConnectionTarget[]): Capability => ({
  key: "webhooks",
  purpose: "",
  methods: [],
  state: "on",
  summary: "",
  signsInWith: "",
  details: [],
  action: null,
  targets,
});
const show = (targets: ConnectionTarget[], canWrite = true) =>
  render(
    <ProjectRouteProvider
      username="tester"
      projectSlug="demo"
      projectId={projectId}
      isMember
      permissions={[
        "integrations:read",
        "integrations:write",
        "settings:write",
      ]}
    >
      <IntegrationCapabilityDetails
        projectId={projectId}
        capability={capability(targets)}
        canWrite={canWrite}
        automations={[]}
        stepGrants={new Map()}
      />
    </ProjectRouteProvider>,
  );
const issueTarget = (
  integration: IssueTrackerProjectIntegrationContract = github,
): ConnectionTarget => ({
  type: "integration",
  integration,
});

beforeEach(() => {
  calls.length = 0;
  refreshes = 0;
  result = { data: { totalUpserted: 2, slackUninstall: null }, error: null };
  channelsResult = { data: { channels: [] }, error: null };
  detailResult = {
    data: { integration: slack, handlingAutomations: [] },
    error: null,
  };
  patchResult = {
    data: { integration: slack, handlingAutomations: [], joins: [] },
    error: null,
  };
});
afterEach(cleanup);

test("read-only details preserve all installations and their own repository approval links", () => {
  const second: IssueTrackerProjectIntegrationContract = {
    ...github,
    id: parseUuidV7("01966a2c-9494-7db5-aa46-0f8f5cbbe002"),
    installationId: "456",
    repoAccess: {
      contents: "read",
      installationSettingsUrl: "https://github.com/settings/installations/456",
    },
  };
  const view = show([issueTarget(), issueTarget(second)], false);
  expect(view.getByText("GitHub installation 123")).toBeTruthy();
  expect(view.getByText("GitHub installation 456")).toBeTruthy();
  expect(
    view
      .getAllByRole("link", { name: /Review the installation/ })
      .map((link) => link.getAttribute("href")),
  ).toEqual([
    "https://github.com/settings/installations/123",
    "https://github.com/settings/installations/456",
  ]);
  expect(
    view.queryByRole("button", { name: /Disconnect|Sync|Connect/ }),
  ).toBeNull();
  expect(calls).toEqual([]);
});

test("App sync sends no credential and refreshes once after success", async () => {
  const view = show([issueTarget()]);
  fireEvent.click(view.getByRole("button", { name: "Sync now" }));
  await view.findByText("Synced 2 work items.");
  expect(calls).toEqual([{ action: "sync", id, body: undefined }]);
  expect(refreshes).toBe(1);
});

for (const kind of ["github_token", "jira", "bitbucket"] as const) {
  const integration: IssueTrackerProjectIntegrationContract =
    kind === "jira"
      ? {
          ...issueBase,
          kind,
          platform: "jira",
          lastSyncedAt: null,
          externalScope: {
            baseUrl: "https://acme.atlassian.net",
            projectKeys: ["PROJ"],
          },
        }
      : kind === "bitbucket"
        ? {
            ...issueBase,
            kind,
            platform: "bitbucket",
            lastSyncedAt: null,
            externalScope: {
              repos: [
                {
                  workspace: "acme",
                  slug: "widgets",
                  fullName: "acme/widgets",
                },
              ],
            },
          }
        : {
            ...issueBase,
            kind,
            platform: "github",
            lastSyncedAt: null,
            externalScope: { repos: [{ id: 1, fullName: "acme/widgets" }] },
          };
  test(`${kind} requests the right credential and passes saved choice unchanged`, async () => {
    const view = show([issueTarget(integration)]);
    fireEvent.click(view.getByRole("button", { name: "Sync now" }));
    expect(
      view.getByRole("region", {
        name: `${kind === "github_token" ? "github" : kind} credentials`,
      }),
    ).toBeTruthy();
    expect(calls).toHaveLength(0);
    fireEvent.click(view.getByRole("button", { name: "Use saved" }));
    await view.findByText("Synced 2 work items.");
    expect(calls).toEqual([
      { action: "sync", id, body: { secretId: "saved" } },
    ]);
  });
  test(`${kind} readonly shows import details without mutation controls`, () => {
    const view = show([issueTarget(integration)], false);
    expect(view.getByText("Never synced")).toBeTruthy();
    if (kind !== "bitbucket")
      expect(view.getByText(/Syncs only when you ask/)).toBeTruthy();
    expect(view.queryByRole("button")).toBeNull();
  });
}

test("failed sync never reports success and permits retry", async () => {
  result = {
    data: null,
    error: { status: 500, value: { detail: "Sync unavailable" } },
  };
  const view = show([issueTarget()]);
  fireEvent.click(view.getByRole("button", { name: "Sync now" }));
  await view.findByRole("alert");
  expect(view.queryByText(/Synced 2/)).toBeNull();
  expect(refreshes).toBe(1);
  result = { data: { totalUpserted: 1 }, error: null };
  fireEvent.click(view.getByRole("button", { name: "Sync now" }));
  await view.findByText("Synced 1 work item.");
});

test("disconnect requires confirmation, preserves work items and refreshes", async () => {
  const view = show([issueTarget()]);
  fireEvent.click(view.getByRole("button", { name: "Disconnect" }));
  expect(calls).toHaveLength(0);
  expect(view.getByText(/Imported work items are kept/)).toBeTruthy();
  fireEvent.click(view.getByRole("button", { name: "Cancel" }));
  expect(view.queryByRole("button", { name: "Confirm disconnect" })).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "Disconnect" }));
  fireEvent.click(view.getByRole("button", { name: "Confirm disconnect" }));
  await view.findByText("Disconnected. Imported work items are kept.");
  expect(calls).toEqual([{ action: "delete", id }]);
  expect(view.queryByRole("button", { name: "Disconnect" })).toBeNull();
  expect(refreshes).toBe(1);
});

test("failed removal keeps details and does not refresh or report success", async () => {
  result = {
    data: null,
    error: { status: 500, value: { detail: "Removal unavailable" } },
  };
  const view = show([issueTarget()]);
  fireEvent.click(view.getByRole("button", { name: "Disconnect" }));
  fireEvent.click(view.getByRole("button", { name: "Confirm disconnect" }));
  await waitFor(() => {
    expect(view.getAllByRole("alert")).toHaveLength(2);
  });
  expect(view.getByText("GitHub installation 123")).toBeTruthy();
  expect(view.queryByText(/Disconnected\./)).toBeNull();
  expect(refreshes).toBe(0);
});

test("Slack readonly shows checklist despite caller having integration write permission", async () => {
  const view = show([{ type: "slack", integration: slack }], false);
  await view.findByTestId("slack-handling-empty");
  expect(view.getByTestId("slack-step-5")).toBeTruthy();
  expect(
    view.queryByRole("button", {
      name: /Choose channels|Change channels|Disconnect|Add @scarn/,
    }),
  ).toBeNull();
  expect(calls).toHaveLength(0);
});

test("Slack picker is inline, patches channel selection and refreshes", async () => {
  channelsResult = {
    data: {
      channels: [
        {
          channelId: "C1",
          name: "general",
          isMember: true,
          isPrivate: false,
          isArchived: false,
          mappedElsewhere: false,
        },
      ],
    },
    error: null,
  };
  const view = show([{ type: "slack", integration: slack }]);
  fireEvent.click(view.getByRole("button", { name: "Choose channels" }));
  const picker = within(
    view.getByRole("region", { name: "Choose Slack channels" }),
  );
  fireEvent.click(await picker.findByRole("checkbox", { name: "#general" }));
  expect(view.queryByRole("dialog")).toBeNull();
  fireEvent.click(picker.getByRole("button", { name: "Save channels" }));
  await waitFor(() => {
    expect(refreshes).toBe(1);
  });
  expect(calls).toEqual([
    { action: "patch", id, body: { channels: [{ channelId: "C1" }] } },
  ]);
  expect(
    view.queryByRole("region", { name: "Choose Slack channels" }),
  ).toBeNull();
});

test("Slack channel error stays visible without success refresh", async () => {
  patchResult = { data: null, error: { status: 500, value: {} } };
  const view = show([{ type: "slack", integration: slack }]);
  fireEvent.click(view.getByRole("button", { name: "Choose channels" }));
  const picker = within(
    view.getByRole("region", { name: "Choose Slack channels" }),
  );
  await picker.findByText("No channels to choose from yet.");
  fireEvent.click(picker.getByRole("button", { name: "Save channels" }));
  await picker.findByRole("alert");
  expect(refreshes).toBe(0);
  expect(
    view.getByRole("region", { name: "Choose Slack channels" }),
  ).toBeTruthy();
});

test("Slack disconnect preserves unconfirmed provider-removal warning", async () => {
  result = { data: { slackUninstall: "unconfirmed" }, error: null };
  const view = show([{ type: "slack", integration: slack }]);
  fireEvent.click(view.getByRole("button", { name: "Disconnect" }));
  fireEvent.click(view.getByRole("button", { name: "Confirm disconnect" }));
  await view.findByText(/Slack didn't confirm/);
  expect(calls).toEqual([{ action: "delete", id }]);
  expect(refreshes).toBe(1);
});
