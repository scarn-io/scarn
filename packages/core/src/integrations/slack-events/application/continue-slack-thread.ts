import {
  sendMessageFromIntegration,
  type SendMessageFromIntegrationDeps,
} from "@scarn/core/conversations/conversation/application/send-message";
import type { SlackProjectIntegration } from "@scarn/core/integrations/project-integration/domain/project-integration-entity";
import type { SlackInstallationEntity } from "@scarn/core/integrations/slack-installation/domain/slack-installation-entity";
import type { DbTransaction } from "@scarn/core/lib/db/db-executor";
import type { Outbox } from "@scarn/core/lib/outbox/outbox";
import { Result } from "@scarn/core/lib/result";
import { ConcurrencyGroupFullError } from "@scarn/core/tasks/task/application/task-group";
import { noopTaskOutcomePort } from "@scarn/core/tasks/task/application/task-outcome-port";
import {
  ignored,
  type SlackEventOutcome,
  type SlackInboundEvent,
} from "../domain/slack-inbound-event";
import { slackThreadKeyOf, type SlackThread } from "../domain/slack-thread";
import type { SlackDirectory } from "./slack-directory";
import {
  enqueueSlackMentionReply,
  rejectSlackMention,
  slackMentionAuthorOf,
  slackMentionRefusalOf,
  slackMentionRequestOf,
  type SlackMention,
} from "./slack-mention";

/**
 * A mention in a thread that already has a Conversation (Phase 8 of
 * `docs/plans/slack-integration.md`): a message in that Conversation, never
 * a new one. Called in the transaction that claims the event, with the
 * integration its channel maps to now; its outcome is recorded there.
 */
export type ContinueSlackThread = {
  handle(
    input: {
      event: SlackInboundEvent;
      installation: SlackInstallationEntity;
      integration: SlackProjectIntegration;
      thread: SlackThread;
    },
    tx: DbTransaction,
  ): Promise<SlackEventOutcome>;
};

export type ContinueSlackThreadDeps = Omit<
  SendMessageFromIntegrationDeps,
  "taskOutcomePort"
> & {
  slackDirectory: Pick<SlackDirectory, "userDisplayName" | "channelName">;
  outbox: Pick<Outbox, "enqueue">;
};

/**
 * The follow-up of a bound thread (decision 22): the mention's request
 * (decision 11) becomes a message in the thread's Conversation authored by
 * its Slack sender, through `sendMessageFromIntegration`, which decides
 * whether it joins a waiting turn, is the next turn or starts a follow-up
 * Task with the thread's stored chat config. The event is `followed_up`
 * with the Task that takes the message, and the mention gets a 👀
 * reaction.
 *
 * - The channel must still map to the thread's integration (decision 12),
 *   else the mention is refused as `channel_not_mapped`.
 * - An empty request is refused as `empty_request`.
 * - A full concurrency group rolls the message's savepoint back, so nothing
 *   is stored, and is refused as `concurrency_group_full` (decision 17).
 *
 * The caller's notify scope wakes workers after commit.
 */
export const continueSlackThread = async (
  input: Parameters<ContinueSlackThread["handle"]>[0],
  deps: ContinueSlackThreadDeps,
  tx: DbTransaction,
): Promise<SlackEventOutcome> => {
  const { event, installation, integration, thread } = input;
  const { channel, ts, user } = event.payload;
  if (!channel || !ts || !user) {
    return ignored("incomplete_mention");
  }
  const mention: SlackMention = {
    event,
    installation,
    user,
    thread: slackThreadKeyOf({
      teamId: thread.teamId,
      channelId: thread.channelId,
      ts: thread.threadTs,
      threadTs: thread.threadTs,
    }),
  };
  if (integration.id !== thread.slackIntegrationId) {
    return await rejectSlackMention(
      mention,
      { reason: "channel_not_mapped", subject: null },
      null,
      deps,
      tx,
    );
  }

  const request = await slackMentionRequestOf(mention, deps);
  if (request.length === 0) {
    return await rejectSlackMention(
      mention,
      { reason: "empty_request", subject: null },
      integration.projectId,
      deps,
      tx,
    );
  }

  const author = await slackMentionAuthorOf(mention, deps);
  let taskId: SlackEventOutcome["taskId"];
  try {
    taskId = await tx.transaction(
      async (savepoint) =>
        Result.unwrap(
          await sendMessageFromIntegration(
            { conversationId: thread.conversationId, body: request },
            author,
            { ...deps, taskOutcomePort: noopTaskOutcomePort },
            savepoint,
          ),
        ).taskId,
    );
  } catch (error) {
    const refusal =
      error instanceof ConcurrencyGroupFullError
        ? slackMentionRefusalOf(error)
        : null;
    if (!refusal) {
      throw error;
    }
    return await rejectSlackMention(
      mention,
      refusal,
      integration.projectId,
      deps,
      tx,
    );
  }

  await enqueueSlackMentionReply(
    mention,
    { kind: "reaction" },
    integration.projectId,
    deps,
    tx,
  );
  return { status: "followed_up", reason: null, taskId };
};

/** The {@link ContinueSlackThread} that sends follow-ups; `deps` is read per mention. */
export const createContinueSlackThread = (
  deps: () => ContinueSlackThreadDeps,
): ContinueSlackThread => ({
  handle: (input, tx) => continueSlackThread(input, deps(), tx),
});
