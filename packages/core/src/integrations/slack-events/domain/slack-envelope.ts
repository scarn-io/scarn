import type { SlackEnvelope } from "@scarn/sdk/automations";
import { parseSlackMentionRequest } from "./slack-mention-request";

const NO_NAMES = { user: () => null, channel: () => null };

/**
 * A mention's `r.event.slack` (decision 2 of
 * `docs/plans/slack-mentions-as-integration-events.md`): facts from the
 * payload only. `threadTs` is the thread's root (`thread_ts ?? ts`) and
 * `text` the message with the bot's own mention removed; no names are
 * looked up, so other mentions stay as ids.
 */
export const slackEnvelopeOf = (input: {
  teamId: string;
  eventId: string;
  channelId: string;
  userId: string;
  ts: string;
  threadTs: string | null;
  text: string | null;
  botUserId: string;
}): SlackEnvelope => ({
  teamId: input.teamId,
  eventId: input.eventId,
  channelId: input.channelId,
  userId: input.userId,
  ts: input.ts,
  threadTs: input.threadTs ?? input.ts,
  text: parseSlackMentionRequest(input.text ?? "", input.botUserId, NO_NAMES),
});
