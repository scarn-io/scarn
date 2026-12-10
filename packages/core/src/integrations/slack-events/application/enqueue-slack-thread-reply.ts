import type { ProjectIntegrationRepo } from "@scarn/core/integrations/project-integration/application/project-integration-repo";
import { isSlackIntegration } from "@scarn/core/integrations/project-integration/domain/project-integration-entity";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { Outbox } from "@scarn/core/lib/outbox/outbox";
import type { SlackThreadReplyPort } from "@scarn/core/tasks/task/application/slack-thread-reply-port";
import type { TaskEntity } from "@scarn/core/tasks/task/domain/task-entity";
import {
  SLACK_MESSAGE_TOPIC,
  slackMessageDedupeKey,
  slackMessageOrderingKey,
  type SlackMessagePayload,
} from "../contracts/slack-message-payload-stored";
import type { SlackThreadRepo } from "./slack-thread-repo";

export type EnqueueSlackThreadReplyDeps = {
  slackThreadRepo: Pick<SlackThreadRepo, "findByConversationId">;
  projectIntegrationRepo: Pick<ProjectIntegrationRepo, "findById">;
  outbox: Pick<Outbox, "enqueue">;
};

type Reply =
  | { kind: "answer" | "failed"; ref: string }
  | { kind: "cancelled"; ref: string; byUserId: string | null };

const enqueueReply = async (
  task: TaskEntity,
  reply: Reply,
  deps: EnqueueSlackThreadReplyDeps,
  tx: DbExecutor,
): Promise<void> => {
  if (task.conversationId === null) {
    return;
  }
  const thread = await deps.slackThreadRepo.findByConversationId(
    task.conversationId,
    tx,
  );
  if (!thread) {
    return;
  }
  const integration = await deps.projectIntegrationRepo.findById(
    thread.slackIntegrationId,
    tx,
  );
  if (!integration || !isSlackIntegration(integration)) {
    return;
  }
  const payload: SlackMessagePayload = {
    installationId: integration.installationRef,
    channelId: thread.channelId,
    threadTs: thread.threadTs,
    ...reply,
  };
  await tx.transaction(async (savepoint) => {
    await deps.outbox.enqueue(savepoint, {
      topic: SLACK_MESSAGE_TOPIC,
      dedupeKey: slackMessageDedupeKey(payload),
      orderingKey: slackMessageOrderingKey(thread),
      projectId: task.projectId,
      payload,
    });
  });
};

/**
 * The {@link SlackThreadReplyPort} that posts to Slack (decision 19 of
 * `docs/plans/slack-integration.md`): when the Task's Conversation is bound
 * to a Slack thread (`slack_threads`), enqueues a `slack.message` in the
 * caller's transaction naming what to render, keyed `<kind>:<ref>` so a
 * re-run of that transaction posts once. A Conversation with no thread, or
 * whose integration is gone, enqueues nothing. The text, error and branch
 * are read when the message is sent.
 */
export const createSlackThreadReplyPort = (
  deps: EnqueueSlackThreadReplyDeps,
): SlackThreadReplyPort => ({
  answered: (task, agentMessageId, tx) =>
    enqueueReply(task, { kind: "answer", ref: agentMessageId }, deps, tx),
  failed: (task, runId, tx) =>
    enqueueReply(task, { kind: "failed", ref: runId }, deps, tx),
  cancelled: (task, byUserId, tx) =>
    enqueueReply(task, { kind: "cancelled", ref: task.id, byUserId }, deps, tx),
});
