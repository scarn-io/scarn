import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { outboxMessages } from "@scarn/core/lib/db/schema";
import type { StoredReadResult } from "@scarn/core/lib/db/stored-json";
import type { OutboxHandlerRegistry } from "./outbox-handler-registry";
import { OutboxMessage } from "./outbox-message";

/**
 * Reads an `outbox_messages` row. `payload_json` and `result_json` belong to
 * the row's topic: `schema_version` is that topic's version, and both
 * columns are read through the readers its handler registered. A row whose
 * topic has no handler, or whose JSON its handler's readers reject, is
 * unreadable. Every topic's readers are tested against its own fixtures;
 * `tests/lib/outbox/fixtures` holds the test-only `test.echo` topic's.
 */

export type OutboxMessageRow = typeof outboxMessages.$inferSelect;

export const readStoredOutboxMessage = (
  row: OutboxMessageRow,
  registry: OutboxHandlerRegistry,
): StoredReadResult<OutboxMessage> => {
  const handler = registry.get(row.topic);
  if (!handler) {
    return {
      success: false,
      reason: `no outbox handler is registered for topic ${row.topic}`,
    };
  }
  const payload = handler.payload(row.schemaVersion, row);
  if (!payload.success) {
    return { success: false, reason: `payload_json: ${payload.reason}` };
  }
  let result: unknown = null;
  if (row.resultJson !== null) {
    const read = handler.result(row.schemaVersion, row);
    if (!read.success) {
      return { success: false, reason: `result_json: ${read.reason}` };
    }
    result = read.value;
  }
  return {
    success: true,
    value: OutboxMessage.rehydrate({
      id: parseUuidV7(row.id),
      topic: row.topic,
      projectId: row.projectId === null ? null : parseUuidV7(row.projectId),
      schemaVersion: row.schemaVersion,
      payload: payload.value,
      dedupeKey: row.dedupeKey,
      orderingKey: row.orderingKey,
      status: row.status,
      attempts: row.attempts,
      nextAttemptAt: row.nextAttemptAt,
      claimedUntil: row.claimedUntil,
      expiresAt: row.expiresAt,
      lastErrorCode: row.lastErrorCode,
      lastErrorMessage: row.lastErrorMessage,
      result,
      createdAt: row.createdAt,
      sentAt: row.sentAt,
    }),
  };
};
