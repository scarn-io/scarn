import {
  createUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";

/** Identifies a Slack thread: its workspace, channel and root message `ts`. */
export type SlackThreadKey = {
  teamId: string;
  channelId: string;
  threadTs: string;
};

/**
 * A Slack thread's Conversation (decision 18): written once by the mention
 * that started the thread and never replaced. `ackTs` is the "On it"
 * message, known once the ack is posted.
 */
export type SlackThread = SlackThreadKey & {
  id: UuidV7;
  conversationId: UuidV7;
  slackIntegrationId: UuidV7;
  ackTs: string | null;
};

/** The thread a mention belongs to: its `thread_ts`, or its own `ts` when it starts one. */
export const slackThreadKeyOf = (input: {
  teamId: string;
  channelId: string;
  ts: string;
  threadTs: string | null;
}): SlackThreadKey => ({
  teamId: input.teamId,
  channelId: input.channelId,
  threadTs: input.threadTs ?? input.ts,
});

export const startSlackThread = (
  input: SlackThreadKey & {
    conversationId: UuidV7;
    slackIntegrationId: UuidV7;
  },
): SlackThread => ({ ...input, id: createUuidV7(), ackTs: null });
