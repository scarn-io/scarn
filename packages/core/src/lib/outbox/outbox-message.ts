import {
  createUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { InvariantViolationError } from "@scarn/core/lib/errors";
import type { OutboxPolicy } from "./outbox-handler";

/**
 * A message to an outside service, written in the transaction that causes
 * it and sent after commit (ADR 0021). The transitions are pure: each
 * returns a new message and the repo persists it.
 *
 * `pending` → `claim` → `sending` → `markSent` | `scheduleRetry` (back to
 * `pending`, or `failed` once attempts or age run out) | `markFailed` |
 * `markCancelled`. `payload` and `result` are the topic's values as read by
 * its stored readers.
 */

export const outboxMessageStatusValues = [
  "pending",
  "sending",
  "sent",
  "failed",
  "cancelled",
] as const;

export type OutboxMessageStatus = (typeof outboxMessageStatusValues)[number];

/** Retry delays before the 1st, 2nd, … retry; the last one repeats. */
export const OUTBOX_RETRY_DELAYS_MS = [
  10_000,
  30_000,
  2 * 60_000,
  10 * 60_000,
  30 * 60_000,
] as const;

/** Each delay is spread by ±this fraction so retries of many messages don't line up. */
export const OUTBOX_RETRY_JITTER = 0.2;

export const OUTBOX_ERROR_MESSAGE_MAX_LENGTH = 1000;

export const OUTBOX_CANCELLED_CODE = "cancelled";

export type OutboxMessageProps = {
  id: UuidV7;
  topic: string;
  projectId: UuidV7 | null;
  schemaVersion: number;
  payload: unknown;
  dedupeKey: string;
  orderingKey: string | null;
  status: OutboxMessageStatus;
  attempts: number;
  nextAttemptAt: Date;
  claimedUntil: Date | null;
  expiresAt: Date;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  result: unknown;
  createdAt: Date;
  sentAt: Date | null;
};

export type CreateOutboxMessageProps = {
  id?: UuidV7 | undefined;
  topic: string;
  projectId: UuidV7 | null;
  schemaVersion: number;
  payload: unknown;
  dedupeKey: string;
  orderingKey: string | null;
  now: Date;
  maxAgeMs: number;
};

export type ScheduleRetryProps = {
  now: Date;
  code: string;
  message?: string | null | undefined;
  retryAfterMs?: number | undefined;
  policy: Pick<OutboxPolicy, "maxAttempts">;
  random?: (() => number) | undefined;
};

const truncateErrorMessage = (
  message: string | null | undefined,
): string | null =>
  message === null || message === undefined
    ? null
    : message.slice(0, OUTBOX_ERROR_MESSAGE_MAX_LENGTH);

/**
 * The delay before the retry that follows attempt `attempts` (1-based),
 * jittered by ±{@link OUTBOX_RETRY_JITTER}. A `retryAfterMs` from the
 * service wins when it is later.
 */
export const outboxRetryDelayMs = (
  attempts: number,
  options: { retryAfterMs?: number | undefined; random?: () => number } = {},
): number => {
  const index = Math.min(
    Math.max(attempts, 1) - 1,
    OUTBOX_RETRY_DELAYS_MS.length - 1,
  );
  const base = OUTBOX_RETRY_DELAYS_MS[index] ?? 0;
  const random = options.random ?? Math.random;
  const jittered = Math.round(
    base * (1 - OUTBOX_RETRY_JITTER + 2 * OUTBOX_RETRY_JITTER * random()),
  );
  return Math.max(jittered, options.retryAfterMs ?? 0);
};

export class OutboxMessage {
  public readonly id: UuidV7;
  public readonly topic: string;
  public readonly projectId: UuidV7 | null;
  public readonly schemaVersion: number;
  public readonly payload: unknown;
  public readonly dedupeKey: string;
  public readonly orderingKey: string | null;
  public readonly status: OutboxMessageStatus;
  public readonly attempts: number;
  public readonly nextAttemptAt: Date;
  public readonly claimedUntil: Date | null;
  public readonly expiresAt: Date;
  public readonly lastErrorCode: string | null;
  public readonly lastErrorMessage: string | null;
  public readonly result: unknown;
  public readonly createdAt: Date;
  public readonly sentAt: Date | null;

  private constructor(props: OutboxMessageProps) {
    this.id = props.id;
    this.topic = props.topic;
    this.projectId = props.projectId;
    this.schemaVersion = props.schemaVersion;
    this.payload = props.payload;
    this.dedupeKey = props.dedupeKey;
    this.orderingKey = props.orderingKey;
    this.status = props.status;
    this.attempts = props.attempts;
    this.nextAttemptAt = props.nextAttemptAt;
    this.claimedUntil = props.claimedUntil;
    this.expiresAt = props.expiresAt;
    this.lastErrorCode = props.lastErrorCode;
    this.lastErrorMessage = props.lastErrorMessage;
    this.result = props.result;
    this.createdAt = props.createdAt;
    this.sentAt = props.sentAt;
  }

  static create(props: CreateOutboxMessageProps): OutboxMessage {
    if (props.topic.trim() === "") {
      throw new InvariantViolationError(
        "Outbox message topic is required",
        "OUTBOX_TOPIC_REQUIRED",
      );
    }
    if (props.dedupeKey.trim() === "") {
      throw new InvariantViolationError(
        "Outbox message dedupe key is required",
        "OUTBOX_DEDUPE_KEY_REQUIRED",
      );
    }
    return new OutboxMessage({
      id: props.id ?? createUuidV7(),
      topic: props.topic,
      projectId: props.projectId,
      schemaVersion: props.schemaVersion,
      payload: props.payload,
      dedupeKey: props.dedupeKey,
      orderingKey: props.orderingKey,
      status: "pending",
      attempts: 0,
      nextAttemptAt: props.now,
      claimedUntil: null,
      expiresAt: new Date(props.now.getTime() + props.maxAgeMs),
      lastErrorCode: null,
      lastErrorMessage: null,
      result: null,
      createdAt: props.now,
      sentAt: null,
    });
  }

  static rehydrate(props: OutboxMessageProps): OutboxMessage {
    return new OutboxMessage(props);
  }

  get isFinished(): boolean {
    return (
      this.status === "sent" ||
      this.status === "failed" ||
      this.status === "cancelled"
    );
  }

  /** Takes a due `pending` message for one attempt, leased until `now + leaseForMs`. */
  claim(now: Date, leaseForMs: number): OutboxMessage {
    this.assertStatus("claim", ["pending"]);
    if (this.nextAttemptAt.getTime() > now.getTime()) {
      throw new InvariantViolationError(
        `Outbox message ${this.id} is not due until ${this.nextAttemptAt.toISOString()}`,
        "OUTBOX_MESSAGE_NOT_DUE",
      );
    }
    return this.with({
      status: "sending",
      attempts: this.attempts + 1,
      claimedUntil: new Date(now.getTime() + leaseForMs),
    });
  }

  markSent(now: Date, result: OutboxMessageProps["result"]): OutboxMessage {
    this.assertStatus("markSent", ["sending"]);
    return this.with({
      status: "sent",
      claimedUntil: null,
      result,
      sentAt: now,
    });
  }

  /**
   * Puts the message back to `pending` after the backoff delay, or marks it
   * `failed` when `policy.maxAttempts` is used up or the next attempt would
   * fall after `expiresAt`.
   */
  scheduleRetry(props: ScheduleRetryProps): OutboxMessage {
    this.assertStatus("scheduleRetry", ["sending"]);
    const nextAttemptAt = new Date(
      props.now.getTime() +
        outboxRetryDelayMs(this.attempts, {
          retryAfterMs: props.retryAfterMs,
          random: props.random ?? Math.random,
        }),
    );
    if (
      this.attempts >= props.policy.maxAttempts ||
      nextAttemptAt.getTime() > this.expiresAt.getTime()
    ) {
      return this.markFailed(props.code, props.message);
    }
    return this.with({
      status: "pending",
      nextAttemptAt,
      claimedUntil: null,
      lastErrorCode: props.code,
      lastErrorMessage: truncateErrorMessage(props.message),
    });
  }

  markFailed(code: string, message?: string | null): OutboxMessage {
    this.assertStatus("markFailed", ["pending", "sending"]);
    return this.with({
      status: "failed",
      claimedUntil: null,
      lastErrorCode: code,
      lastErrorMessage: truncateErrorMessage(message),
    });
  }

  markCancelled(reason: string): OutboxMessage {
    this.assertStatus("markCancelled", ["pending", "sending"]);
    return this.with({
      status: "cancelled",
      claimedUntil: null,
      lastErrorCode: OUTBOX_CANCELLED_CODE,
      lastErrorMessage: truncateErrorMessage(reason),
    });
  }

  toProps(): OutboxMessageProps {
    return {
      id: this.id,
      topic: this.topic,
      projectId: this.projectId,
      schemaVersion: this.schemaVersion,
      payload: this.payload,
      dedupeKey: this.dedupeKey,
      orderingKey: this.orderingKey,
      status: this.status,
      attempts: this.attempts,
      nextAttemptAt: this.nextAttemptAt,
      claimedUntil: this.claimedUntil,
      expiresAt: this.expiresAt,
      lastErrorCode: this.lastErrorCode,
      lastErrorMessage: this.lastErrorMessage,
      result: this.result,
      createdAt: this.createdAt,
      sentAt: this.sentAt,
    };
  }

  private with(changes: Partial<OutboxMessageProps>): OutboxMessage {
    return new OutboxMessage({ ...this.toProps(), ...changes });
  }

  private assertStatus(
    transition: string,
    allowed: readonly OutboxMessageStatus[],
  ): void {
    if (!allowed.includes(this.status)) {
      throw new InvariantViolationError(
        `Outbox message ${this.id} can't ${transition} while ${this.status}`,
        "OUTBOX_MESSAGE_INVALID_TRANSITION",
      );
    }
  }
}
