import {
  and,
  asc,
  eq,
  gt,
  inArray,
  lt,
  lte,
  notExists,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor, DbTransaction } from "@scarn/core/lib/db/db-executor";
import { outboxMessages } from "@scarn/core/lib/db/schema";
import { PersistenceError } from "@scarn/core/lib/errors";
import type { OutboxHandlerRegistry } from "./outbox-handler-registry";
import {
  OUTBOX_ERROR_MESSAGE_MAX_LENGTH,
  type OutboxMessage,
} from "./outbox-message";
import { readStoredOutboxMessage } from "./outbox-message-stored";
import type {
  OutboxExpectedState,
  OutboxInsertResult,
  OutboxLockedRow,
  OutboxLockQuery,
  OutboxPendingSummary,
  OutboxRepo,
} from "./outbox-repo";
import type { PrunableOutboxStatus } from "./outbox-retention";

export const OUTBOX_UNREADABLE_CODE = "unreadable";

const olderOnSameKey = alias(outboxMessages, "older_on_same_key");

const notWaitingBehindOlderOnSameKey = (tx: DbTransaction): SQL =>
  notExists(
    tx
      .select({ one: sql`1` })
      .from(olderOnSameKey)
      .where(
        and(
          eq(olderOnSameKey.orderingKey, outboxMessages.orderingKey),
          inArray(olderOnSameKey.status, ["pending", "sending"]),
          or(
            lt(olderOnSameKey.createdAt, outboxMessages.createdAt),
            and(
              eq(olderOnSameKey.createdAt, outboxMessages.createdAt),
              lt(olderOnSameKey.id, outboxMessages.id),
            ),
          ),
        ),
      ),
  );

const inScope = (query: OutboxLockQuery): SQL | undefined =>
  and(
    inArray(outboxMessages.topic, [...query.topics]),
    query.ids === undefined
      ? undefined
      : inArray(outboxMessages.id, [...query.ids]),
  );

export class DrizzleOutboxRepo implements OutboxRepo {
  constructor(private readonly registry: OutboxHandlerRegistry) {}

  async insert(
    message: OutboxMessage,
    tx: DbTransaction,
  ): Promise<OutboxInsertResult> {
    const inserted = await tx
      .insert(outboxMessages)
      .values({
        id: message.id,
        topic: message.topic,
        projectId: message.projectId,
        schemaVersion: message.schemaVersion,
        payloadJson: message.payload,
        dedupeKey: message.dedupeKey,
        orderingKey: message.orderingKey,
        status: message.status,
        attempts: message.attempts,
        nextAttemptAt: message.nextAttemptAt,
        claimedUntil: message.claimedUntil,
        expiresAt: message.expiresAt,
        lastErrorCode: message.lastErrorCode,
        lastErrorMessage: message.lastErrorMessage,
        resultJson: message.result,
        createdAt: message.createdAt,
        sentAt: message.sentAt,
      })
      .onConflictDoNothing({
        target: [outboxMessages.topic, outboxMessages.dedupeKey],
      })
      .returning({ id: outboxMessages.id });
    const insertedId = inserted[0]?.id;
    if (insertedId !== undefined) {
      return { id: parseUuidV7(insertedId), inserted: true };
    }
    const [existing] = await tx
      .select({ id: outboxMessages.id })
      .from(outboxMessages)
      .where(
        and(
          eq(outboxMessages.topic, message.topic),
          eq(outboxMessages.dedupeKey, message.dedupeKey),
        ),
      );
    if (!existing) {
      throw new PersistenceError(
        `Outbox message ${message.topic}/${message.dedupeKey} conflicted but was not found`,
        "OUTBOX_MESSAGE_CONFLICT_NOT_FOUND",
      );
    }
    return { id: parseUuidV7(existing.id), inserted: false };
  }

  async findById(id: UuidV7, db?: DbExecutor): Promise<OutboxMessage | null> {
    const executor = db ?? getDb();
    const [row] = await executor
      .select()
      .from(outboxMessages)
      .where(eq(outboxMessages.id, id));
    if (!row) {
      return null;
    }
    const read = readStoredOutboxMessage(row, this.registry);
    if (!read.success) {
      throw new PersistenceError(
        `Outbox message ${row.id} is unreadable: ${read.reason}`,
        "OUTBOX_MESSAGES_ROW_UNREADABLE",
      );
    }
    return read.value;
  }

  async lockDue(
    query: OutboxLockQuery,
    limit: number,
    tx: DbTransaction,
  ): Promise<OutboxLockedRow[]> {
    if (query.topics.length === 0 || query.ids?.length === 0 || limit <= 0) {
      return [];
    }
    const rows = await tx
      .select()
      .from(outboxMessages)
      .where(
        and(
          inScope(query),
          eq(outboxMessages.status, "pending"),
          lte(outboxMessages.nextAttemptAt, query.now),
          gt(outboxMessages.expiresAt, query.now),
          notWaitingBehindOlderOnSameKey(tx),
        ),
      )
      .orderBy(asc(outboxMessages.nextAttemptAt), asc(outboxMessages.id))
      .limit(limit)
      .for("update", { of: outboxMessages, skipLocked: true });
    return rows.map((row) => ({
      id: parseUuidV7(row.id),
      read: readStoredOutboxMessage(row, this.registry),
    }));
  }

  async lockStale(
    query: OutboxLockQuery,
    tx: DbTransaction,
  ): Promise<OutboxLockedRow | null> {
    if (query.topics.length === 0 || query.ids?.length === 0) {
      return null;
    }
    const [row] = await tx
      .select()
      .from(outboxMessages)
      .where(
        and(
          inScope(query),
          or(
            and(
              eq(outboxMessages.status, "sending"),
              lt(outboxMessages.claimedUntil, query.now),
            ),
            and(
              eq(outboxMessages.status, "pending"),
              lte(outboxMessages.expiresAt, query.now),
            ),
          ),
        ),
      )
      .orderBy(asc(outboxMessages.id))
      .limit(1)
      .for("update", { of: outboxMessages, skipLocked: true });
    return row
      ? {
          id: parseUuidV7(row.id),
          read: readStoredOutboxMessage(row, this.registry),
        }
      : null;
  }

  async update(
    message: OutboxMessage,
    expected: OutboxExpectedState,
    tx: DbTransaction,
  ): Promise<boolean> {
    const updated = await tx
      .update(outboxMessages)
      .set({
        status: message.status,
        attempts: message.attempts,
        nextAttemptAt: message.nextAttemptAt,
        claimedUntil: message.claimedUntil,
        lastErrorCode: message.lastErrorCode,
        lastErrorMessage: message.lastErrorMessage,
        resultJson: message.result,
        sentAt: message.sentAt,
      })
      .where(
        and(
          eq(outboxMessages.id, message.id),
          eq(outboxMessages.status, expected.status),
          eq(outboxMessages.attempts, expected.attempts),
        ),
      )
      .returning({ id: outboxMessages.id });
    return updated.length > 0;
  }

  async markUnreadable(
    id: UuidV7,
    reason: string,
    tx: DbTransaction,
  ): Promise<void> {
    await tx
      .update(outboxMessages)
      .set({
        status: "failed",
        claimedUntil: null,
        lastErrorCode: OUTBOX_UNREADABLE_CODE,
        lastErrorMessage: reason.slice(0, OUTBOX_ERROR_MESSAGE_MAX_LENGTH),
      })
      .where(eq(outboxMessages.id, id));
  }

  async deleteFinishedBefore(
    status: PrunableOutboxStatus,
    before: Date,
    limit: number,
    db?: DbExecutor,
  ): Promise<number> {
    if (limit <= 0) {
      return 0;
    }
    const executor = db ?? getDb();
    const age =
      status === "sent" ? outboxMessages.sentAt : outboxMessages.nextAttemptAt;
    const batch = executor
      .select({ id: outboxMessages.id })
      .from(outboxMessages)
      .where(and(eq(outboxMessages.status, status), lt(age, before)))
      .limit(limit)
      .for("update", { skipLocked: true });
    const deleted = await executor
      .delete(outboxMessages)
      .where(inArray(outboxMessages.id, batch))
      .returning({ id: outboxMessages.id });
    return deleted.length;
  }

  async summarizePending(
    topics: readonly string[],
    now: Date,
    db?: DbExecutor,
  ): Promise<OutboxPendingSummary[]> {
    if (topics.length === 0) {
      return [];
    }
    const executor = db ?? getDb();
    const rows = await executor
      .select({
        topic: outboxMessages.topic,
        pending: sql<number>`count(*)::int`,
        due: sql<number>`(count(*) filter (where ${outboxMessages.nextAttemptAt} <= ${now} and ${outboxMessages.expiresAt} > ${now}))::int`,
        oldestCreatedAt: sql<Date>`min(${outboxMessages.createdAt})`.mapWith(
          outboxMessages.createdAt,
        ),
      })
      .from(outboxMessages)
      .where(
        and(
          eq(outboxMessages.status, "pending"),
          inArray(outboxMessages.topic, [...topics]),
        ),
      )
      .groupBy(outboxMessages.topic)
      .orderBy(asc(outboxMessages.topic));
    return rows;
  }
}
