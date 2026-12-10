import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { SlackThread, SlackThreadKey } from "../domain/slack-thread";

export type SlackThreadRepo = {
  findByKey(
    key: SlackThreadKey,
    dbExecutor?: DbExecutor,
  ): Promise<SlackThread | null>;
  /** The thread bound to Conversation `conversationId`, if any. */
  findByConversationId(
    conversationId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<SlackThread | null>;
  /**
   * Inserts the thread's row. Returns false, inserting nothing, when the
   * thread already has one: a row is never replaced.
   */
  insert(thread: SlackThread, dbExecutor?: DbExecutor): Promise<boolean>;
  /** Records the posted ack's `ts`; does nothing when the thread is gone. */
  setAckTs(
    key: SlackThreadKey,
    ackTs: string,
    dbExecutor?: DbExecutor,
  ): Promise<void>;
  /** Which of `integrationIds` have started at least one thread. */
  listIntegrationIdsWithThreads(
    integrationIds: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<Set<UuidV7>>;
};
