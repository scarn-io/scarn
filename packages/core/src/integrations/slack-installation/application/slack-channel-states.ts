import type {
  SlackChannel,
  SlackWebApi,
} from "@scarn/core/integrations/slack-api/application/slack-web-api";
import { SlackApiError } from "@scarn/core/integrations/slack-api/domain/slack-api-error";

export type SlackChannelState = Pick<
  SlackChannel,
  "name" | "isMember" | "isPrivate" | "isArchived"
>;

/**
 * Asks Slack (`conversations.info`) about each channel. A channel Slack
 * can't describe is left out, so its live fields stay unknown.
 */
export const readSlackChannelStates = async (
  token: string,
  channelIds: readonly string[],
  slackWebApi: Pick<SlackWebApi, "conversationInfo">,
): Promise<Map<string, SlackChannelState>> => {
  const states = new Map<string, SlackChannelState>();
  const results = await Promise.all(
    channelIds.map(async (channelId) => {
      try {
        return await slackWebApi.conversationInfo(token, channelId);
      } catch (error) {
        if (error instanceof SlackApiError) return null;
        throw error;
      }
    }),
  );
  results.forEach((channel, index) => {
    const channelId = channelIds[index];
    if (channel && channelId !== undefined) {
      states.set(channelId, {
        name: channel.name,
        isMember: channel.isMember,
        isPrivate: channel.isPrivate,
        isArchived: channel.isArchived,
      });
    }
  });
  return states;
};
