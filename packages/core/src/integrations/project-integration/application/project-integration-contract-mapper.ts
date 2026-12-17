import { assertNever } from "@scarn/core/lib/assert-never";
import type { GitHubInstallationEntity } from "@scarn/core/integrations/github-installation/domain/github-installation-entity";
import {
  githubInstallationSettingsUrl,
  installationContentsAccess,
} from "@scarn/core/integrations/github-installation/domain/github-installation-grants";
import type {
  IssueTrackerProjectIntegration,
  ProjectIntegrationEntity,
  SlackProjectIntegration,
} from "../domain/project-integration-entity";
import type {
  IssueTrackerProjectIntegrationContract,
  ProjectIntegrationContract,
  SlackProjectIntegrationContract,
} from "../contracts/project-integration-contracts";

const sharedContractFields = (
  integration: ProjectIntegrationEntity,
  now: Date,
) => ({
  id: integration.id,
  projectId: integration.projectId,
  status: integration.status,
  lastError: integration.lastError,
  createdAt: (integration.createdAt ?? now).toISOString(),
  updatedAt: (integration.updatedAt ?? now).toISOString(),
});

/**
 * What the Slack contract reads beyond the integration: its installation
 * (team name, whether it's active) and, when this response asked Slack,
 * each channel's live state.
 */
export type SlackIntegrationContractContext = {
  installation: { teamName: string | null; isActive: boolean } | null;
  channelStates?: ReadonlyMap<
    string,
    { name: string; isMember: boolean; isPrivate: boolean; isArchived: boolean }
  >;
  /** Whether a mention has started a thread; unknown (null) when not looked up. */
  firstMentionAccepted?: boolean;
};

/**
 * What a `github_app` contract reads beyond the integration: its
 * installation, for the contents permission GitHub has granted. `undefined`
 * when the caller didn't look it up; null when there is no stored row.
 */
export type GitHubAppIntegrationContractContext = {
  githubInstallation?: GitHubInstallationEntity | null;
};

export const projectIntegrationEntityToContract = (
  integration: ProjectIntegrationEntity,
  now: Date,
  slack: SlackIntegrationContractContext = { installation: null },
  github: GitHubAppIntegrationContractContext = {},
): ProjectIntegrationContract =>
  integration.category === "issue_tracker"
    ? issueTrackerIntegrationToContract(integration, now, github)
    : slackIntegrationToContract(integration, now, slack);

/**
 * `botInChannels` is known only when the caller asked Slack about every
 * channel; `firstMentionAccepted` only when the caller looked it up.
 */
export const slackIntegrationToContract = (
  integration: SlackProjectIntegration,
  now: Date,
  {
    installation,
    channelStates,
    firstMentionAccepted,
  }: SlackIntegrationContractContext,
): SlackProjectIntegrationContract => {
  const channels = integration.scope.channels.map((channel) => {
    const live = channelStates?.get(channel.channelId);
    return {
      channelId: channel.channelId,
      name: live?.name ?? channel.name,
      isMember: live?.isMember ?? null,
      isPrivate: live?.isPrivate ?? null,
      isArchived: live?.isArchived ?? null,
    };
  });
  const allKnown = channels.every((channel) => channel.isMember !== null);
  return {
    ...sharedContractFields(integration, now),
    kind: integration.kind,
    category: integration.category,
    teamId: integration.scope.teamId,
    teamName: installation?.teamName ?? null,
    channels,
    setup: {
      installed: installation?.isActive ?? false,
      channelsChosen: channels.length > 0,
      botInChannels:
        channelStates && allKnown
          ? channels.length > 0 &&
            channels.every((channel) => channel.isMember === true)
          : null,
      firstMentionAccepted: firstMentionAccepted ?? null,
    },
  };
};

export const issueTrackerIntegrationToContract = (
  integration: IssueTrackerProjectIntegration,
  now: Date,
  { githubInstallation }: GitHubAppIntegrationContractContext = {},
): IssueTrackerProjectIntegrationContract => {
  const base = {
    ...sharedContractFields(integration, now),
    category: integration.category,
    lastSyncedAt: integration.lastSyncedAt
      ? integration.lastSyncedAt.toISOString()
      : null,
    firstSyncHorizonDays: integration.firstSyncHorizonDays,
  };
  switch (integration.kind) {
    case "github_app":
      return {
        ...base,
        kind: integration.kind,
        platform: integration.platform,
        authMode: integration.authMode,
        installationId: integration.installationId,
        externalScope: { repos: integration.scope.repos },
        repoAccess:
          githubInstallation === undefined
            ? null
            : {
                contents: installationContentsAccess(
                  githubInstallation?.grants ?? null,
                ),
                installationSettingsUrl: githubInstallationSettingsUrl(
                  integration.installationId,
                  githubInstallation,
                ),
              },
      };
    case "github_token":
      return {
        ...base,
        kind: integration.kind,
        platform: integration.platform,
        authMode: integration.authMode,
        externalScope: { repos: integration.scope.repos },
      };
    case "bitbucket":
      return {
        ...base,
        kind: integration.kind,
        platform: integration.platform,
        authMode: integration.authMode,
        externalScope: { repos: integration.scope.repos },
      };
    case "jira":
      return {
        ...base,
        kind: integration.kind,
        platform: integration.platform,
        authMode: integration.authMode,
        externalScope: integration.scope,
      };
    default:
      return assertNever(integration);
  }
};
