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
 * A Slack thread mentions started something in: written once by the first
 * mention and never replaced. It owns the pipeline runs mentions start
 * (decision 11 of `docs/plans/slack-mention-pipelines.md`). `ackTs` is the "On it" message, known once the ack is posted.
 */
export type SlackThread = SlackThreadKey & {
  id: UuidV7;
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
  input: SlackThreadKey & { slackIntegrationId: UuidV7 },
): SlackThread => ({ ...input, id: createUuidV7(), ackTs: null });

/**
 * How long a Slack thread is kept, from its `created_at`, once it has no
 * runs: the pipeline-run prune deletes it with its last run.
 */
export const SLACK_THREAD_RETENTION_DAYS = 30;

const MS_PER_DAY = 24 * 60 * 60 * 1_000;

/** Threads with no runs created before this are let go. */
export const slackThreadsCreatedBefore = (now: Date): Date =>
  new Date(now.getTime() - SLACK_THREAD_RETENTION_DAYS * MS_PER_DAY);
