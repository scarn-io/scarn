import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { AutomationRepo } from "@scarn/core/pipeline-definitions/automation/application/automation-repo";
import { listSlackMentionAutomations } from "@scarn/core/pipeline-definitions/automation/application/slack-mention-checks";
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
  automationRepo: Pick<AutomationRepo, "listByProjectId">;
  slackInstallationRepo: Pick<SlackInstallationRepo, "findById">;
  slackThreadRepo: Pick<SlackThreadRepo, "listIntegrationIdsWithThreads">;
};

/**
 * The integration's contract with its installation, the live channel
 * states when the caller has them, and the project's automations that
 * handle mentions.
 */
export const toSlackIntegrationDetail = async (
  integration: SlackProjectIntegration,
  {
    channelStates,
  }: { channelStates: ReadonlyMap<string, SlackChannelState> | null },
  deps: SlackIntegrationDetailDeps,
): Promise<SlackIntegrationDetail> => {
  const [installation, handlingAutomations, withThreads] = await Promise.all([
    deps.slackInstallationRepo.findById(integration.installationRef as UuidV7),
    listSlackMentionAutomations(integration.projectId, deps.automationRepo),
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
    handlingAutomations,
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
