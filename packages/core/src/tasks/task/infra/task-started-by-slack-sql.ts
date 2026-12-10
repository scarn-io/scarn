/** SQL and mapping for the Slack thread that started an integration's chat, for the Task reads. */
import { sql } from "drizzle-orm";
import {
  slackThreadPermalink,
  type SlackStartContract,
} from "@scarn/core/common/contracts/started-by";
import { readStoredConversationMessageExternalAuthor } from "@scarn/core/conversations/conversation/contracts/conversation-message-author-stored";
import { readStoredProjectIntegrationScope } from "@scarn/core/integrations/project-integration/contracts/project-integration-scope-stored";
import {
  conversationMessages,
  slackThreads,
  tasks,
} from "@scarn/core/lib/db/schema";

type SlackThreadColumns = {
  teamId: string;
  channelId: string;
  threadTs: string;
};

/** The Slack thread whose mention started an integration's chat. */
export const startedBySlackThreadSql = sql<SlackThreadColumns | null>`case when ${tasks.startedByIntegrationId} is not null then (
  select jsonb_build_object('teamId', s.team_id, 'channelId', s.channel_id, 'threadTs', s.thread_ts)
  from ${slackThreads} s
  where s.conversation_id = ${tasks.conversationId}
    and s.slack_integration_id = ${tasks.startedByIntegrationId}
  limit 1
) end`;

/** Who wrote an integration's chat's first message, outside Scarn. */
export const startedByExternalAuthorSql = sql<unknown>`case when ${tasks.startedByIntegrationId} is not null then (
  select m.author_external_json from ${conversationMessages} m
  where m.conversation_id = ${tasks.conversationId} and m.author_kind = 'person'
  order by m.created_at asc, m.id asc limit 1
) end`;

export type StartedBySlackColumns = {
  startedByIntegrationKind: string | null;
  startedByIntegrationSchemaVersion: number | null;
  startedByIntegrationScopeJson: unknown;
  startedBySlackThread: SlackThreadColumns | null;
  startedByExternalAuthor: unknown;
};

const channelNameOf = (
  columns: StartedBySlackColumns,
  channelId: string,
): string | null => {
  if (
    columns.startedByIntegrationKind === null ||
    columns.startedByIntegrationSchemaVersion === null
  ) {
    return null;
  }
  const scope = readStoredProjectIntegrationScope(
    columns.startedByIntegrationSchemaVersion,
    {
      kind: columns.startedByIntegrationKind,
      externalScopeJson: columns.startedByIntegrationScopeJson,
    },
  );
  if (!scope.success || scope.value.kind !== "slack") {
    return null;
  }
  return (
    scope.value.scope.channels.find(
      (channel) => channel.channelId === channelId,
    )?.name ?? null
  );
};

/**
 * The sender (the first message's Slack author), the channel's name from the
 * integration's scope, and a link to the thread; `null` without a thread.
 */
export const slackStartOf = (
  columns: StartedBySlackColumns,
): SlackStartContract | null => {
  const thread = columns.startedBySlackThread;
  if (thread === null) {
    return null;
  }
  const author = readStoredConversationMessageExternalAuthor(
    columns.startedByExternalAuthor,
  );
  const senderName =
    author.success && author.value?.provider === "slack"
      ? author.value.displayName || null
      : null;
  return {
    senderName,
    channelId: thread.channelId,
    channelName: channelNameOf(columns, thread.channelId),
    permalink: slackThreadPermalink(thread),
  };
};
