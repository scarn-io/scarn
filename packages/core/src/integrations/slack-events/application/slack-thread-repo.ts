import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { SlackThread, SlackThreadKey } from "../domain/slack-thread";

export type SlackThreadRepo = {
  findByKey(
    key: SlackThreadKey,
    dbExecutor?: DbExecutor,
  ): Promise<SlackThread | null>;
  findById(id: UuidV7, dbExecutor?: DbExecutor): Promise<SlackThread | null>;
  /**
   * The thread's row, inserted with `create` when it has none, locked for
   * update until the transaction ends, so a concurrent mention in the same
   * thread waits and the retention prune can't delete it meanwhile. An
   * existing row is returned as it is (never replaced).
   */
  findOrCreate(
    create: SlackThreadKey & { slackIntegrationId: UuidV7 },
    dbExecutor: DbExecutor,
  ): Promise<SlackThread>;
  /**
   * Deletes those of `ids` created before `createdBefore` that no pipeline
   * run references, skipping threads another transaction holds. Returns
   * the number deleted.
   */
  deleteWithoutRuns(
    ids: readonly UuidV7[],
    createdBefore: Date,
    dbExecutor: DbExecutor,
  ): Promise<number>;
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
