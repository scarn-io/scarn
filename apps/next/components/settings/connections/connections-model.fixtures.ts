import type {
  IssueTrackerProjectIntegrationContract,
  ManagedConnectionContract,
  ProjectConnectorContract,
  SlackProjectIntegrationContract,
} from "@scarn/api/frontend-contracts";
import type { ConnectionsInput } from "./connections-model";

const timestamp = "2026-12-17T00:00:00Z";
export const fixtureId = (value: number) =>
  `019b2b50-0000-7000-8000-${value.toString(16).padStart(12, "0")}` as ManagedConnectionContract["id"];
const shared = {
  id: fixtureId(1),
  projectId: fixtureId(2),
  status: "active" as const,
  lastError: null,
  createdAt: timestamp,
  updatedAt: timestamp,
};
const issueTracker = {
  ...shared,
  category: "issue_tracker" as const,
  lastSyncedAt: null,
  firstSyncHorizonDays: null,
};

export function integration(
  kind: IssueTrackerProjectIntegrationContract["kind"] = "github_app",
): IssueTrackerProjectIntegrationContract {
  switch (kind) {
    case "github_app":
      return {
        ...issueTracker,
        kind,
        platform: "github",
        authMode: "github_app",
        installationId: "123",
        externalScope: { repos: [{ id: 1, fullName: "acme/repo" }] },
        repoAccess: {
          contents: "write",
          installationSettingsUrl:
            "https://github.com/settings/installations/123",
        },
      };
    case "github_token":
      return {
        ...issueTracker,
        kind,
        platform: "github",
        authMode: "user_credential",
        externalScope: { repos: [{ id: 1, fullName: "acme/repo" }] },
      };
    case "jira":
      return {
        ...issueTracker,
        kind,
        platform: "jira",
        authMode: "user_credential",
        externalScope: {
          baseUrl: "https://acme.atlassian.net",
          projectKeys: ["SCARN"],
        },
      };
    case "bitbucket":
      return {
        ...issueTracker,
        kind,
        platform: "bitbucket",
        authMode: "user_credential",
        externalScope: {
          repos: [{ workspace: "acme", slug: "repo", fullName: "acme/repo" }],
        },
      };
  }
}

export const slackInstall = (): SlackProjectIntegrationContract => ({
  ...shared,
  kind: "slack",
  category: "chat",
  teamId: "T1",
  teamName: "Acme",
  channels: [
    {
      channelId: "C1",
      name: "general",
      isMember: true,
      isPrivate: false,
      isArchived: false,
    },
  ],
  setup: {
    installed: true,
    channelsChosen: true,
    botInChannels: true,
    firstMentionAccepted: null,
  },
});

export const managedConnection = (
  overrides: Partial<ManagedConnectionContract> = {},
): ManagedConnectionContract => ({
  id: fixtureId(3),
  projectId: fixtureId(2),
  name: "custom",
  label: "Custom",
  preset: null,
  resource: "https://mcp.example.com",
  issuerOrigin: "https://auth.example.com",
  suppliedClient: null,
  scopes: null,
  key: null,
  state: "ready",
  reasonCode: null,
  generation: 1,
  version: 1,
  connectedBy: null,
  account: { userName: "Alice", workspaceName: "Acme", identityVerified: true },
  grantedScopes: [],
  reconnectBy: null,
  candidate: null,
  lastRevocation: null,
  createdAt: timestamp,
  updatedAt: timestamp,
  ...overrides,
});

export const connector = (
  overrides: Partial<ProjectConnectorContract> = {},
): ProjectConnectorContract => ({
  id: "github",
  source: "catalog",
  orphaned: false,
  label: "GitHub",
  description: "GitHub tools",
  options: [],
  auth: [
    {
      id: "oauth",
      type: "oauth",
      label: null,
      fields: [],
      available: true,
      unavailableReason: null,
      unavailableMessage: null,
    },
  ],
  signsIn: true,
  isSetOnEachMachine: false,
  oauthStartable: true,
  connection: null,
  machineOverrides: 0,
  ...overrides,
});

export const input = (
  overrides: Partial<ConnectionsInput> = {},
): ConnectionsInput => ({
  integrations: [],
  slackIntegrations: [],
  connectors: [],
  mcpConnections: [],
  automations: [],
  githubAppConfigured: true,
  slackConfigured: true,
  ...overrides,
});
