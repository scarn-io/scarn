import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor, DbTransaction } from "@scarn/core/lib/db/db-executor";
import type { StoredReadResult } from "@scarn/core/lib/db/stored-json";
import type { OutboxMessage, OutboxMessageStatus } from "./outbox-message";
import type { PrunableOutboxStatus } from "./outbox-retention";

export type OutboxInsertResult = {
  id: UuidV7;
  /** False when a message with the same topic and dedupe key already existed. */
  inserted: boolean;
};

/** Which rows a lock may take: those of `topics`, and with `ids`, only those. */
export type OutboxLockQuery = {
  topics: readonly string[];
  now: Date;
  ids?: readonly UuidV7[] | undefined;
};

/** A row locked by the current transaction, read through its topic's readers. */
export type OutboxLockedRow = {
  id: UuidV7;
  read: StoredReadResult<OutboxMessage>;
};

/** The state a row must still be in for an update to apply. */
export type OutboxExpectedState = {
  status: OutboxMessageStatus;
  attempts: number;
};

export type OutboxRepo = {
  /** Inserts `message`, or returns the id of the one already stored for its topic and dedupe key. */
  insert(
    message: OutboxMessage,
    tx: DbTransaction,
  ): Promise<OutboxInsertResult>;
  findById(id: UuidV7, db?: DbExecutor): Promise<OutboxMessage | null>;
  /**
   * Locks up to `limit` due `pending` messages (`FOR UPDATE SKIP LOCKED`)
   * that have not expired and are not waiting behind an older `pending` or
   * `sending` message with the same `ordering_key`.
   */
  lockDue(
    query: OutboxLockQuery,
    limit: number,
    tx: DbTransaction,
  ): Promise<OutboxLockedRow[]>;
  /**
   * Locks one stale message (`FOR UPDATE SKIP LOCKED`): `sending` with its
   * lease run out, or `pending` past its `expires_at`.
   */
  lockStale(
    query: OutboxLockQuery,
    tx: DbTransaction,
  ): Promise<OutboxLockedRow | null>;
  /** Stores `message`'s state if its row is still in `expected`; false otherwise. */
  update(
    message: OutboxMessage,
    expected: OutboxExpectedState,
    tx: DbTransaction,
  ): Promise<boolean>;
  /** Marks a row its topic's readers reject as `failed` with `unreadable`, so it is not picked up again. */
  markUnreadable(id: UuidV7, reason: string, tx: DbTransaction): Promise<void>;
  /**
   * Deletes up to `limit` messages in `status` older than `before` (see
   * `outbox-retention.ts` for which timestamp), of any topic, skipping rows
   * another transaction holds. Returns how many it deleted.
   */
  deleteFinishedBefore(
    status: PrunableOutboxStatus,
    before: Date,
    limit: number,
    db?: DbExecutor,
  ): Promise<number>;
  /** Per topic of `topics` with `pending` messages: how many, how many are due at `now`, and the oldest's `created_at`. */
  summarizePending(
    topics: readonly string[],
    now: Date,
    db?: DbExecutor,
  ): Promise<OutboxPendingSummary[]>;
};

export type OutboxPendingSummary = {
  topic: string;
  pending: number;
  due: number;
  oldestCreatedAt: Date;
};
