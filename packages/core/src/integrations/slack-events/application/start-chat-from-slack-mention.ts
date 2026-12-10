import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import {
  startChat,
  type StartChatDeps,
} from "@scarn/core/conversations/conversation/application/start-chat";
import type { ProjectIntegrationRepo } from "@scarn/core/integrations/project-integration/application/project-integration-repo";
import type { SlackProjectIntegration } from "@scarn/core/integrations/project-integration/domain/project-integration-entity";
import type { SlackInstallationEntity } from "@scarn/core/integrations/slack-installation/domain/slack-installation-entity";
import type { DbTransaction } from "@scarn/core/lib/db/db-executor";
import type { Outbox } from "@scarn/core/lib/outbox/outbox";
import { Result } from "@scarn/core/lib/result";
import {
  ignored,
  type SlackEventOutcome,
  type SlackInboundEvent,
} from "../domain/slack-inbound-event";
import { slackThreadKeyOf, startSlackThread } from "../domain/slack-thread";
import type { ContinueSlackThread } from "./continue-slack-thread";
import type { SlackDirectory } from "./slack-directory";
import {
  enqueueSlackMentionReply,
  rejectSlackMention,
  slackMentionAuthorOf,
  slackMentionRefusalOf,
  slackMentionRequestOf,
  type SlackMention,
} from "./slack-mention";
import type { SlackMentionHandler } from "./slack-mention-handler";
import type { SlackThreadRepo } from "./slack-thread-repo";

export type StartChatFromSlackMentionDeps = StartChatDeps & {
  projectIntegrationRepo: Pick<
    ProjectIntegrationRepo,
    "findSlackByChannel" | "save"
  >;
  slackThreadRepo: Pick<SlackThreadRepo, "findByKey" | "insert">;
  slackDirectory: Pick<SlackDirectory, "userDisplayName" | "channelName">;
  continueSlackThread: ContinueSlackThread;
  outbox: Pick<Outbox, "enqueue">;
};

/** Thrown inside the start's savepoint when another mention started the thread first. */
class SlackThreadAlreadyStarted extends Error {}

const startThread = async (
  mention: SlackMention,
  integration: SlackProjectIntegration,
  request: string,
  deps: StartChatFromSlackMentionDeps,
  tx: DbTransaction,
): Promise<UuidV7> =>
  await tx.transaction(async (savepoint) => {
    const author = await slackMentionAuthorOf(mention, deps);
    const started = Result.unwrap(
      await startChat(
        { projectId: integration.projectId, body: request },
        {
          kind: "integration",
          integrationId: integration.id,
          surface: integration.settings,
          author,
        },
        { ...deps, dbExecutor: savepoint },
      ),
    );
    const inserted = await deps.slackThreadRepo.insert(
      startSlackThread({
        ...mention.thread,
        conversationId: started.conversationId,
        slackIntegrationId: integration.id,
      }),
      savepoint,
    );
    if (!inserted) {
      throw new SlackThreadAlreadyStarted();
    }
    return started.taskId;
  });

const continueThread = async (
  mention: SlackMention,
  integration: SlackProjectIntegration,
  deps: StartChatFromSlackMentionDeps,
  tx: DbTransaction,
): Promise<SlackEventOutcome | null> => {
  const thread = await deps.slackThreadRepo.findByKey(mention.thread, tx);
  return thread
    ? await deps.continueSlackThread.handle(
        {
          event: mention.event,
          installation: mention.installation,
          integration,
          thread,
        },
        tx,
      )
    : null;
};

/**
 * An `@scarn` mention in a thread Scarn hasn't seen starts a chat (Phase 6
 * of `docs/plans/slack-integration.md`), in the transaction that claimed the
 * event:
 *
 * - An unmapped channel, or a request that is empty once the bot's mention
 *   is removed, is refused with an ephemeral message to the sender.
 * - A thread that already has a Conversation goes to
 *   {@link ContinueSlackThread}, whatever state its latest Task is in.
 * - Otherwise `startChat` runs with the integration as the source (its
 *   settings over the project's chat defaults, started by the integration,
 *   the request as the first message authored by the Slack sender), the
 *   thread's `slack_threads` row is written and an `ack` is enqueued.
 * - The start runs in a savepoint: a missing or unfit environment, another
 *   chat config problem, or a full concurrency group with no room to wait
 *   rolls it back and is refused with an ephemeral message; config
 *   problems also set the integration's `last_error`.
 *
 * Names in the request and the sender's are looked up through the
 * {@link SlackDirectory} (cached; a failed lookup keeps the raw id). The
 * caller commits, then wakes workers and kicks the outbox.
 */
export const startChatFromSlackMention = async (
  input: { event: SlackInboundEvent; installation: SlackInstallationEntity },
  deps: StartChatFromSlackMentionDeps,
  tx: DbTransaction,
): Promise<SlackEventOutcome> => {
  const { event, installation } = input;
  const { channel, ts, threadTs, user } = event.payload;
  if (!channel || !ts || !user) {
    return ignored("incomplete_mention");
  }
  const mention: SlackMention = {
    event,
    installation,
    user,
    thread: slackThreadKeyOf({
      teamId: event.teamId,
      channelId: channel,
      ts,
      threadTs,
    }),
  };

  const integration = await deps.projectIntegrationRepo.findSlackByChannel(
    event.teamId,
    channel,
    tx,
  );
  if (!integration) {
    return await rejectSlackMention(
      mention,
      { reason: "channel_not_mapped", subject: null },
      null,
      deps,
      tx,
    );
  }

  const continued = await continueThread(mention, integration, deps, tx);
  if (continued) {
    return continued;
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

  let taskId: UuidV7;
  try {
    taskId = await startThread(mention, integration, request, deps, tx);
  } catch (error) {
    if (error instanceof SlackThreadAlreadyStarted) {
      return (
        (await continueThread(mention, integration, deps, tx)) ??
        ignored("thread_already_started")
      );
    }
    const refusal = slackMentionRefusalOf(error);
    if (!refusal) {
      throw error;
    }
    if (refusal.lastError !== null) {
      await deps.projectIntegrationRepo.save(
        integration.withLastError(refusal.lastError, deps.timeProvider.now()),
        tx,
      );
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
    { kind: "ack", ref: taskId },
    integration.projectId,
    deps,
    tx,
  );
  return { status: "started", reason: null, taskId };
};

/** The {@link SlackMentionHandler} that starts chats; `deps` is read per mention. */
export const createStartChatSlackMentionHandler = (
  deps: () => StartChatFromSlackMentionDeps,
): SlackMentionHandler => ({
  handle: (input, tx) => startChatFromSlackMention(input, deps(), tx),
});
