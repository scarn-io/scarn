import {
  createUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";

export const SLACK_INBOUND_EVENT_STATUSES = [
  "received",
  "started",
  "followed_up",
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

/** The parts of a Slack event we use; the envelope is not kept. */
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
};

/**
 * How processing ended for one event. `reason` is free text; besides the
 * chat path's, a mention that starts pipelines records `no_rule` (no
 * automation handles it) or `skipped` (a route targets `skip`) when
 * `ignored`, and `run_held` when its run waits behind the thread's open
 * run. `pipelineRunId` is the run the mention started or was held for.
 * `alsoMatched` names the further matching `slack.mention` rules
 * (`<automationKey>/<ruleKey>`) that weren't started (decision 10).
 * `senderName` is the mention's sender as Slack displays them, when known.
 */
export type SlackEventOutcome = {
  status: SlackInboundEventFinalStatus;
  reason: string | null;
  taskId: UuidV7 | null;
  pipelineRunId: UuidV7 | null;
  alsoMatched?: readonly string[];
  senderName?: string | null;
};

/** The reasons a mention that starts pipelines records (decision 15). */
export const SLACK_MENTION_RUN_REASONS = [
  "no_rule",
  "skipped",
  "run_held",
] as const;
export type SlackMentionRunReason = (typeof SLACK_MENTION_RUN_REASONS)[number];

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
