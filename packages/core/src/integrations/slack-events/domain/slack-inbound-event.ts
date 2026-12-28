import {
  createUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import type { JsonValue } from "@scarn/sdk/contracts/pipeline-document";

export const SLACK_INBOUND_EVENT_STATUSES = [
  "received",
  "started",
  "ignored",
  "rejected",
  "failed",
] as const;
export type SlackInboundEventStatus =
  (typeof SLACK_INBOUND_EVENT_STATUSES)[number];

export type SlackInboundEventFinalStatus = Exclude<
  SlackInboundEventStatus,
  "received"
>;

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

/**
 * How processing ended for one event. `reason` is free text: a mention
 * records `no_rule` (no automation handles it) or `no_matching_project`
 * when `ignored`. `pipelineRunId` is the run the mention started.
 * Each matching rule is recorded as a shared dispatch, not an event outcome.
 * `senderName` is the mention's sender as Slack displays them, when known.
 */
export type SlackEventOutcome = {
  status: SlackInboundEventFinalStatus;
  reason: string | null;
  taskId: UuidV7 | null;
  pipelineRunId: UuidV7 | null;
  senderName?: string | null;
};

/**
 * One signed event from Slack's Events API, stored before the 200 so a
 * retried delivery (same `eventId`) is recognised, then processed after the
 * response. `received` until processing claims it.
 */
export type SlackInboundEvent = {
  id: UuidV7;
  eventId: string;
  teamId: string;
  slackUserId: string | null;
  type: string;
  payload: SlackEventPayload;
  status: SlackInboundEventStatus;
  reason: string | null;
  taskId: UuidV7 | null;
  pipelineRunId: UuidV7 | null;
  receivedAt: Date;
  processedAt: Date | null;
};

export const receiveSlackInboundEvent = (input: {
  eventId: string;
  teamId: string;
  payload: SlackEventPayload;
  receivedAt: Date;
}): SlackInboundEvent => ({
  id: createUuidV7(),
  eventId: input.eventId,
  teamId: input.teamId,
  slackUserId: input.payload.user,
  type: input.payload.type,
  payload: input.payload,
  status: "received",
  reason: null,
  taskId: null,
  pipelineRunId: null,
  receivedAt: input.receivedAt,
  processedAt: null,
});

export const ignored = (reason: string): SlackEventOutcome => ({
  status: "ignored",
  reason,
  taskId: null,
  pipelineRunId: null,
});

/** The workspace lifecycle events that revoke an installation. */
export const SLACK_LIFECYCLE_EVENT_TYPES: readonly string[] = [
  "app_uninstalled",
  "tokens_revoked",
];

/**
 * Whether an event was posted by a bot, or by Scarn's own bot user. Such
 * events are never acted on, so Scarn can't answer itself in a loop.
 */
export const isBotAuthored = (
  payload: SlackEventPayload,
  botUserId: string | null,
): boolean =>
  payload.botId !== null || (botUserId !== null && payload.user === botUserId);
