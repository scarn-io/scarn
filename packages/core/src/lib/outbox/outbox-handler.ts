import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbTransaction } from "@scarn/core/lib/db/db-executor";
import type { StoredReader } from "@scarn/core/lib/db/stored-json";
import type { OutboxMessage } from "./outbox-message";

/**
 * How a topic's messages are sent: the handler for one topic, registered
 * once in `di.ts` (ADR 0021, `docs/plans/outbox.md` decision 6). Handlers are
 * transport and rendering only; `onSent` and `onGaveUp` run in a short
 * transaction after the send for follow-up writes.
 *
 * Durations are in milliseconds.
 */

/** What happens when a send may or may not have reached the service (decision 9). */
export type OutboxRetryOnUnknownOutcome = "never" | "once" | "always";

export type OutboxPolicy = {
  maxAttempts: number;
  maxAgeMs: number;
  leaseForMs: number;
  concurrency: number;
  retryOnUnknownOutcome: OutboxRetryOnUnknownOutcome;
};

/** The stored JSON columns a topic's payload reader receives. */
export type StoredOutboxPayloadColumns = { payloadJson: unknown };

/** The stored JSON columns a topic's result reader receives. */
export type StoredOutboxResultColumns = { resultJson: unknown };

export type OutboxSendContext = {
  messageId: UuidV7;
  attempt: number;
};

export type OutboxSendOutcome<R> =
  | { kind: "sent"; result: R }
  | { kind: "retry"; code: string; retryAfterMs?: number }
  | { kind: "failed"; code: string }
  | { kind: "cancelled"; reason: string }
  | { kind: "unknown"; code: string };

/** Why a message was given up on, passed to `onGaveUp`. */
export type OutboxGaveUpError = {
  code: string;
  message: string | null;
};

export type OutboxHandler<P, R> = {
  topic: string;
  /** The `schema_version` new messages of this topic are written at. */
  schemaVersion: number;
  payload: StoredReader<StoredOutboxPayloadColumns, P>;
  result: StoredReader<StoredOutboxResultColumns, R>;
  policy: OutboxPolicy;
  send(payload: P, ctx: OutboxSendContext): Promise<OutboxSendOutcome<R>>;
  onSent?(message: OutboxMessage, result: R, tx: DbTransaction): Promise<void>;
  onGaveUp?(
    message: OutboxMessage,
    error: OutboxGaveUpError,
    tx: DbTransaction,
  ): Promise<void>;
};

/** A handler of any topic, as the registry holds it. */
export type AnyOutboxHandler = OutboxHandler<unknown, unknown>;
