import type { JsonValue } from "@scarn/shared-core/pipelines";

/**
 * The parts of a Slack event processing reads, and the verified event as
 * Slack sent it (`raw`, absent on rows stored before it was kept); the
 * envelope is not kept.
 */
export type SlackEventPayload = {
  type: string;
  channel: string | null;
  ts: string | null;
  threadTs: string | null;
  text: string | null;
  user: string | null;
  botId: string | null;
  eventTs: string | null;
  /** `tokens_revoked`: the bot user ids whose tokens were revoked. */
  revokedBotUserIds: string[] | null;
  /** `r.event.payload` of a mention rule. */
  raw?: Record<string, JsonValue>;
};
