/**
 * A mention, its request with names resolved, its refusals and the
 * `slack.message`s they enqueue.
 */
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { CONVERSATION_MESSAGE_BODY_MAX_LENGTH } from "@scarn/core/conversations/conversation/domain/conversation-message-entity";
import type { SlackInstallationEntity } from "@scarn/core/integrations/slack-installation/domain/slack-installation-entity";
import type { DbTransaction } from "@scarn/core/lib/db/db-executor";
import type { Outbox } from "@scarn/core/lib/outbox/outbox";
import {
  SLACK_MESSAGE_TOPIC,
  slackMessageDedupeKey,
  slackMessageOrderingKey,
  type SlackEphemeralReason,
  type SlackMessagePayload,
} from "../contracts/slack-message-payload-stored";
import type {
  SlackEventOutcome,
  SlackInboundEvent,
} from "../domain/slack-inbound-event";
import {
  parseSlackMentionRequest,
  slackMentionReferences,
} from "../domain/slack-mention-request";
import type { SlackThreadKey } from "../domain/slack-thread";
import type { SlackDirectory } from "./slack-directory";

/** An `app_mention` with its sender and the thread it belongs to. */
export type SlackMention = {
  event: SlackInboundEvent;
  installation: SlackInstallationEntity;
  user: string;
  thread: SlackThreadKey;
};

export type SlackMentionRefusal = {
  reason: SlackEphemeralReason;
  subject: string | null;
};

type OutboxDeps = { outbox: Pick<Outbox, "enqueue"> };
type DirectoryDeps = {
  slackDirectory: Pick<SlackDirectory, "userDisplayName" | "channelName">;
};

export type SlackMentionReply =
  | { kind: "run_ack"; ref: string; held: boolean }
  | { kind: "reaction" }
  | { kind: "ephemeral"; reason: SlackEphemeralReason; subject: string | null };

const payloadOf = (
  mention: SlackMention,
  reply: SlackMentionReply,
): SlackMessagePayload | null => {
  const target = {
    installationId: mention.installation.id,
    channelId: mention.thread.channelId,
    threadTs: mention.thread.threadTs,
  };
  const mentionTs = mention.event.payload.ts ?? null;
  switch (reply.kind) {
    case "run_ack":
      return {
        ...target,
        kind: "run_ack",
        ref: reply.ref,
        mentionTs,
        held: reply.held,
      };
    case "reaction":
      return mentionTs
        ? { ...target, kind: "reaction", ref: mention.event.id, mentionTs }
        : null;
    case "ephemeral":
      return {
        ...target,
        kind: "ephemeral",
        ref: mention.event.id,
        user: mention.user,
        reason: reply.reason,
        subject: reply.subject,
      };
  }
};

/** Enqueues a `slack.message` about the mention, in its thread's order. */
export const enqueueSlackMentionReply = async (
  mention: SlackMention,
  reply: SlackMentionReply,
  projectId: UuidV7 | null,
  deps: OutboxDeps,
  tx: DbTransaction,
): Promise<void> => {
  const payload = payloadOf(mention, reply);
  if (!payload) {
    return;
  }
  await deps.outbox.enqueue(tx, {
    topic: SLACK_MESSAGE_TOPIC,
    dedupeKey: slackMessageDedupeKey(payload),
    orderingKey: slackMessageOrderingKey(mention.thread),
    projectId,
    payload,
  });
};

/** Refuses the mention: an ephemeral to its sender, recorded `rejected`. */
export const rejectSlackMention = async (
  mention: SlackMention,
  refusal: SlackMentionRefusal,
  projectId: UuidV7 | null,
  deps: OutboxDeps,
  tx: DbTransaction,
): Promise<SlackEventOutcome> => {
  await enqueueSlackMentionReply(
    mention,
    { kind: "ephemeral", reason: refusal.reason, subject: refusal.subject },
    projectId,
    deps,
    tx,
  );
  return {
    status: "rejected",
    reason: refusal.reason,
    taskId: null,
    pipelineRunId: null,
  };
};

/** The request with names resolved (decision 11); lookups that fail leave the raw id. */
export const slackMentionRequestOf = async (
  mention: SlackMention,
  deps: DirectoryDeps,
): Promise<string> => {
  const text = mention.event.payload.text ?? "";
  const botUserId = mention.installation.botUserId;
  const references = slackMentionReferences(text, botUserId);
  const [users, channels] = await Promise.all([
    Promise.all(
      references.userIds.map(
        async (id) =>
          [
            id,
            await deps.slackDirectory.userDisplayName(mention.installation, id),
          ] as const,
      ),
    ),
    Promise.all(
      references.channelIds.map(
        async (id) =>
          [
            id,
            await deps.slackDirectory.channelName(mention.installation, id),
          ] as const,
      ),
    ),
  ]);
  const userNames = new Map(users);
  const channelNames = new Map(channels);
  return parseSlackMentionRequest(text, botUserId, {
    user: (id) => userNames.get(id) ?? null,
    channel: (id) => channelNames.get(id) ?? null,
  }).slice(0, CONVERSATION_MESSAGE_BODY_MAX_LENGTH);
};
