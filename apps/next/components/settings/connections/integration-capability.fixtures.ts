import type {
  IssueTrackerProjectIntegrationContract,
  SlackProjectIntegrationContract,
} from "@scarn/api/frontend-contracts";
import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";

export const projectId = parseUuidV7("01966a2c-9494-7db5-aa46-0f8f5cbbe000");
export const id = parseUuidV7("01966a2c-9494-7db5-aa46-0f8f5cbbe001");
export const base = {
  id,
  projectId,
  status: "active" as const,
  lastError: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};
export const issueBase = {
  ...base,
  category: "issue_tracker" as const,
  firstSyncHorizonDays: null,
  lastSyncedAt: null,
  authMode: "user_credential" as const,
};
export const github: Extract<
  IssueTrackerProjectIntegrationContract,
  { kind: "github_app" }
> = {
  ...issueBase,
  kind: "github_app",
  platform: "github",
  authMode: "github_app",
  installationId: "123",
  externalScope: { repos: [{ id: 1, fullName: "acme/widgets" }] },
  repoAccess: {
    contents: "none",
    installationSettingsUrl: "https://github.com/settings/installations/123",
  },
};
export const slack: SlackProjectIntegrationContract = {
  ...base,
  kind: "slack",
  category: "chat",
  teamId: "T1",
  teamName: "Acme",
  channels: [],
  setup: {
    installed: true,
    channelsChosen: false,
    botInChannels: null,
    firstMentionAccepted: null,
  },
};
