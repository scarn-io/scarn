import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import { resolveChatConfig } from "@scarn/core/conversations/chat-config/domain/chat-config";
import type { ProjectRepo } from "@scarn/core/projects/project/application/project-repo";
import type { ProjectIntegrationRepo } from "@scarn/core/integrations/project-integration/application/project-integration-repo";
import { slackIntegrationToContract } from "@scarn/core/integrations/project-integration/application/project-integration-contract-mapper";
import type { SlackIntegrationDetail } from "@scarn/core/integrations/project-integration/contracts/slack-integration-contracts";
import type { SlackProjectIntegration } from "@scarn/core/integrations/project-integration/domain/project-integration-entity";
import type { SlackWebApi } from "@scarn/core/integrations/slack-api/application/slack-web-api";
import type { SlackThreadRepo } from "@scarn/core/integrations/slack-events/application/slack-thread-repo";
import type { SlackBotTokenReader } from "./slack-bot-token-reader";
import type { SlackInstallationRepo } from "./slack-installation-repo";
import {
  readSlackChannelStates,
  type SlackChannelState,
} from "./slack-channel-states";
import { loadProjectSlackIntegration } from "./slack-integration-access";

export type SlackIntegrationDetailDeps = {
  timeProvider: TimeProvider;
  projectRepo: Pick<ProjectRepo, "load">;
  slackInstallationRepo: Pick<SlackInstallationRepo, "findById">;
  slackThreadRepo: Pick<SlackThreadRepo, "listIntegrationIdsWithThreads">;
};

/**
 * The integration's contract with its installation, the live channel
 * states when the caller has them, and the config a new thread resolves
 * to over the project's chat defaults.
 */
export const toSlackIntegrationDetail = async (
  integration: SlackProjectIntegration,
  {
    channelStates,
  }: { channelStates: ReadonlyMap<string, SlackChannelState> | null },
  deps: SlackIntegrationDetailDeps,
): Promise<SlackIntegrationDetail> => {
  const [installation, project, withThreads] = await Promise.all([
    deps.slackInstallationRepo.findById(integration.installationRef as UuidV7),
    deps.projectRepo.load(integration.projectId),
    deps.slackThreadRepo.listIntegrationIdsWithThreads([integration.id]),
  ]);
  return {
    integration: slackIntegrationToContract(
      integration,
      deps.timeProvider.now(),
      {
        installation,
        ...(channelStates ? { channelStates } : {}),
        firstMentionAccepted: withThreads.has(integration.id),
      },
    ),
    effective: resolveChatConfig({
      surface: integration.settings,
      project: project?.chatDefaults ?? null,
    }),
  };
};

export type GetSlackIntegrationDeps = SlackIntegrationDetailDeps & {
  userAuthz: UserAuthorizationService;
  projectIntegrationRepo: Pick<ProjectIntegrationRepo, "findById">;
  slackInstallationRepo: Pick<SlackInstallationRepo, "findById">;
  slackBotTokens: SlackBotTokenReader;
  slackWebApi: Pick<SlackWebApi, "conversationInfo">;
};

/**
 * `GET /projects/:projectId/integrations/:integrationId/slack`: the
 * integration with each channel's live state from Slack
 * (`conversations.info`), which fills the setup checklist's
 * `botInChannels`. Requires `integrations:read`.
 */
export const getSlackIntegration = async (
  { projectId, integrationId }: { projectId: UuidV7; integrationId: UuidV7 },
  deps: GetSlackIntegrationDeps,
): Promise<SlackIntegrationDetail> => {
  await deps.userAuthz.requireProjectPermission({
    projectId,
    permission: "integrations:read",
  });
  const integration = await loadProjectSlackIntegration(
    { projectId, integrationId },
    deps.projectIntegrationRepo,
  );
  const installation = await deps.slackInstallationRepo.findById(
    integration.installationRef as UuidV7,
  );
  if (!installation) {
    throw new ResourceNotFoundError("Slack installation", integrationId);
  }
  const channelStates = installation.isActive
    ? await readSlackChannelStates(
        deps.slackBotTokens.read(installation),
        integration.scope.channels.map((channel) => channel.channelId),
        deps.slackWebApi,
      )
    : null;
  return await toSlackIntegrationDetail(integration, { channelStates }, deps);
};
