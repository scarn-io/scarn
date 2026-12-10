import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import type { ProjectIntegrationRepo } from "@scarn/core/integrations/project-integration/application/project-integration-repo";
import { isSlackIntegration } from "@scarn/core/integrations/project-integration/domain/project-integration-entity";
import type { SlackChannelList } from "@scarn/core/integrations/project-integration/contracts/slack-integration-contracts";
import type {
  SlackChannel,
  SlackWebApi,
} from "@scarn/core/integrations/slack-api/application/slack-web-api";
import type { SlackBotTokenReader } from "./slack-bot-token-reader";
import type { SlackInstallationRepo } from "./slack-installation-repo";
import {
  loadActiveSlackInstallation,
  loadProjectSlackIntegration,
} from "./slack-integration-access";

const PAGE_SIZE = 200;
const MAX_PAGES = 25;

export type ListSlackChannelsDeps = {
  userAuthz: UserAuthorizationService;
  projectIntegrationRepo: ProjectIntegrationRepo;
  slackInstallationRepo: SlackInstallationRepo;
  slackBotTokens: SlackBotTokenReader;
  slackWebApi: Pick<SlackWebApi, "listConversations">;
};

/**
 * `GET /projects/:projectId/integrations/slack/channels`: the channels the
 * picker offers for the project's Slack integration (`integrationId`, or
 * its only one): public channels plus private channels the bot is in, not
 * archived, sorted by name. `mappedElsewhere` marks the ones another
 * project already listens in. Requires `integrations:write`.
 */
export const listSlackChannels = async (
  {
    projectId,
    integrationId,
  }: { projectId: UuidV7; integrationId: UuidV7 | null },
  deps: ListSlackChannelsDeps,
): Promise<SlackChannelList> => {
  await deps.userAuthz.requireProjectPermission({
    projectId,
    permission: "integrations:write",
  });
  const integration = integrationId
    ? await loadProjectSlackIntegration(
        { projectId, integrationId },
        deps.projectIntegrationRepo,
      )
    : (await deps.projectIntegrationRepo.listByProjectId(projectId)).find(
        isSlackIntegration,
      );
  if (!integration) {
    throw new ResourceNotFoundError("Slack integration", projectId);
  }
  const installation = await loadActiveSlackInstallation(
    integration,
    deps.slackInstallationRepo,
  );
  const token = deps.slackBotTokens.read(installation);

  const channels: SlackChannel[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await deps.slackWebApi.listConversations(token, {
      types: ["public_channel", "private_channel"],
      excludeArchived: true,
      limit: PAGE_SIZE,
      ...(cursor ? { cursor } : {}),
    });
    channels.push(...result.channels);
    if (!result.nextCursor) break;
    cursor = result.nextCursor;
  }

  const visible = channels.filter(
    (channel) => !channel.isPrivate || channel.isMember,
  );
  const mappings = await deps.projectIntegrationRepo.listSlackChannelMappings(
    integration.scope.teamId,
    visible.map((channel) => channel.id),
  );
  const elsewhere = new Set(
    mappings
      .filter((mapping) => mapping.integrationId !== integration.id)
      .map((mapping) => mapping.channelId),
  );
  return {
    teamId: integration.scope.teamId,
    channels: visible
      .map((channel) => ({
        channelId: channel.id,
        name: channel.name,
        isMember: channel.isMember,
        isPrivate: channel.isPrivate,
        isArchived: channel.isArchived,
        mappedElsewhere: elsewhere.has(channel.id),
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
};
