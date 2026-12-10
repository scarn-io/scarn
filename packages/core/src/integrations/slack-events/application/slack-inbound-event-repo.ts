import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { StoredReadResult } from "@scarn/core/lib/db/stored-json";
import type {
  SlackEventOutcome,
  SlackInboundEvent,
} from "../domain/slack-inbound-event";

export type ClaimedSlackInboundEvent = {
  id: UuidV7;
  read: StoredReadResult<SlackInboundEvent>;
};

export type SlackInboundEventRepo = {
  /**
   * Stores a new event. False when a row with the same `eventId` already
   * exists (a retried delivery); nothing is written then.
   */
  insertIfNew(
    event: SlackInboundEvent,
    dbExecutor?: DbExecutor,
  ): Promise<boolean>;
  /**
   * Locks the row if it is still `received` (`FOR UPDATE SKIP LOCKED`), so
   * a background task and the sweep never both process it. Null when it is
   * gone, already processed, or locked by another processor. Call it in a
   * transaction and record the outcome in the same one.
   */
  claimReceived(
    id: UuidV7,
    dbExecutor: DbExecutor,
  ): Promise<ClaimedSlackInboundEvent | null>;
  /** Ends processing of a claimed row. */
  finish(
    id: UuidV7,
    outcome: SlackEventOutcome,
    processedAt: Date,
    dbExecutor: DbExecutor,
  ): Promise<void>;
  /** Ids of rows still `received` that arrived before `before`, oldest first. */
  listStaleReceivedIds(
    before: Date,
    limit: number,
    dbExecutor?: DbExecutor,
  ): Promise<UuidV7[]>;
  /** Deletes up to `limit` events received before `before`, in any status; returns how many. */
  deleteReceivedBefore(
    before: Date,
    limit: number,
    dbExecutor?: DbExecutor,
  ): Promise<number>;
  findByEventId(
    eventId: string,
    dbExecutor?: DbExecutor,
  ): Promise<SlackInboundEvent | null>;
};
