import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TaskEntity } from "../domain/task-entity";

/**
 * Told, in the transaction that caused it, when a Task's conversation has
 * something to say in the Slack thread it is bound to (decision 19 of
 * `docs/plans/slack-integration.md`): the agent's answer, a failure with no
 * retry left, or a person's cancel. The Slack side implements it and posts
 * only for a conversation that has a thread; `tasks/` never imports
 * `integrations/`. The caller that owns the transaction kicks the outbox
 * once it commits.
 */
export type SlackThreadReplyPort = {
  answered(
    task: TaskEntity,
    agentMessageId: UuidV7,
    tx: DbExecutor,
  ): Promise<void>;
  failed(task: TaskEntity, runId: UuidV7, tx: DbExecutor): Promise<void>;
  cancelled(
    task: TaskEntity,
    byUserId: UuidV7 | null,
    tx: DbExecutor,
  ): Promise<void>;
};

/** For contexts with no Slack: nothing is posted. */
export const noopSlackThreadReplyPort: SlackThreadReplyPort = {
  answered: async () => {},
  failed: async () => {},
  cancelled: async () => {},
};
