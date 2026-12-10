import type { Logger } from "@scarn/observability/logging";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import { InvariantViolationError } from "@scarn/core/lib/errors";
import type { DbTransaction } from "@scarn/core/lib/db/db-executor";
import { runWithConcurrency } from "@scarn/core/lib/run-with-concurrency";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import { logOutboxPending } from "./log-outbox-pending";
import type { AnyOutboxHandler, OutboxSendOutcome } from "./outbox-handler";
import type { OutboxHandlerRegistry } from "./outbox-handler-registry";
import type { OutboxMessage } from "./outbox-message";
import type {
  OutboxLockedRow,
  OutboxLockQuery,
  OutboxRepo,
} from "./outbox-repo";

/**
 * Sends due outbox messages (ADR 0021, `docs/plans/outbox.md` decisions
 * 7–10 and 12).
 *
 * A dispatch first settles stale messages, one short transaction each: a
 * `sending` message whose lease ran out (its process died mid-send) is an
 * unknown outcome, and a `pending` message past `expires_at` is given up.
 * Then it claims batches in one short transaction each (`FOR UPDATE SKIP
 * LOCKED`: status `sending`, `claimed_until = now + leaseFor`, `attempts +
 * 1`), sends them with no transaction open, at most `policy.concurrency` at
 * once per topic, and records each outcome, with `onSent` / `onGaveUp`, in
 * its own short transaction. A record only applies while the row is still
 * the `sending` attempt this dispatcher claimed, so a send that outlived its
 * lease can't overwrite what the sweep decided since.
 *
 * Unknown outcomes follow `retryOnUnknownOutcome` and are recorded with
 * `unknown_outcome` as the code. For `once`, a message whose previous
 * attempt also ended `unknown_outcome` is given up, so it gets one retry per
 * run of unknown outcomes. Only
 * registered topics are read, so rows of a topic another process handles
 * are left alone. A row its topic's readers reject is marked `failed` with
 * `unreadable` and logged.
 *
 * Every attempt logs its topic, id, attempt, outcome, code and duration,
 * never the payload. A sweep (no `ids`) also logs the pending backlog per
 * topic before it starts and its counts when it ends; a kick doesn't.
 */

export const OUTBOX_UNKNOWN_OUTCOME_CODE = "unknown_outcome";
export const OUTBOX_HANDLER_ERROR_CODE = "handler_error";
export const OUTBOX_LEASE_EXPIRED_CODE = "lease_expired";
export const OUTBOX_EXPIRED_CODE = "expired";

export type OutboxDispatchOptions = {
  /** Only these messages; the kick after commit passes the ids it enqueued. */
  ids?: readonly UuidV7[] | undefined;
  /** Most messages claimed, plus most stale messages settled, in one dispatch. */
  limit: number;
  /** No new batch is claimed once this much wall-clock time has passed. */
  budgetMs: number;
};

export type OutboxDispatchResult = {
  claimed: number;
  sent: number;
  retrying: number;
  failed: number;
  cancelled: number;
  /** Outcomes not recorded because the message was no longer this dispatcher's claim. */
  lost: number;
  /** Stale messages settled: expired leases and expired pending messages. */
  recovered: number;
  unreadable: number;
};

type Settled = "sent" | "retrying" | "failed" | "cancelled" | "lost";

type Claimed = { handler: AnyOutboxHandler; message: OutboxMessage };

type Attempt = {
  outcome: OutboxSendOutcome<unknown>;
  errorMessage: string | null;
};

// eslint-disable-next-line local/no-unknown-parameter-type -- a caught error has no known shape
const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export class OutboxDispatcher {
  constructor(
    private readonly registry: OutboxHandlerRegistry,
    private readonly repo: OutboxRepo,
    private readonly timeProvider: TimeProvider,
    private readonly logger: Logger,
  ) {}

  async dispatch(
    options: OutboxDispatchOptions,
  ): Promise<OutboxDispatchResult> {
    const startedAt = performance.now();
    const withinBudget = () => performance.now() - startedAt < options.budgetMs;
    const result: OutboxDispatchResult = {
      claimed: 0,
      sent: 0,
      retrying: 0,
      failed: 0,
      cancelled: 0,
      lost: 0,
      recovered: 0,
      unreadable: 0,
    };
    const topics = this.registry.topics();
    if (topics.length === 0) {
      return result;
    }
    const query = (): OutboxLockQuery => ({
      topics,
      now: this.timeProvider.now(),
      ids: options.ids,
    });
    const isSweep = options.ids === undefined;
    if (isSweep) {
      await logOutboxPending(
        { repo: this.repo, logger: this.logger },
        topics,
        this.timeProvider.now(),
      );
    }

    while (result.recovered < options.limit && withinBudget()) {
      const settled = await this.settleOneStale(query(), result);
      if (settled === null) break;
      result.recovered += 1;
      result[settled] += 1;
    }

    while (result.claimed < options.limit && withinBudget()) {
      const batch = await this.claimBatch(
        query(),
        options.limit - result.claimed,
        result,
      );
      if (batch.length === 0) break;
      result.claimed += batch.length;
      await this.sendBatch(batch, result);
    }
    if (isSweep) {
      this.logger.info(
        { ...result, durationMs: Math.round(performance.now() - startedAt) },
        "outbox sweep",
      );
    }
    return result;
  }

  private async settleOneStale(
    query: OutboxLockQuery,
    result: OutboxDispatchResult,
  ): Promise<Settled | null> {
    for (;;) {
      const settled = await getDb().transaction(async (tx) => {
        const locked = await this.repo.lockStale(query, tx);
        if (locked === null) return null;
        const readable = await this.readOrMarkUnreadable(locked, tx);
        if (readable === null) return "unreadable" as const;
        const handler = this.handlerFor(readable);
        const now = this.timeProvider.now();
        const next =
          readable.status === "sending"
            ? this.applyUnknown(
                readable,
                handler,
                OUTBOX_LEASE_EXPIRED_CODE,
                now,
              )
            : readable.markFailed(OUTBOX_EXPIRED_CODE, null);
        if (readable.status === "sending") {
          this.logger.warn(
            {
              topic: readable.topic,
              id: readable.id,
              attempt: readable.attempts,
              status: next.status,
            },
            "outbox lease expired mid-send; the message may have been sent",
          );
        }
        return await this.store(readable, next, handler, tx);
      });
      if (settled !== "unreadable") return settled;
      result.unreadable += 1;
    }
  }

  private async claimBatch(
    query: OutboxLockQuery,
    limit: number,
    result: OutboxDispatchResult,
  ): Promise<Claimed[]> {
    return await getDb().transaction(async (tx) => {
      const locked = await this.repo.lockDue(query, limit, tx);
      const claimed: Claimed[] = [];
      for (const row of locked) {
        const readable = await this.readOrMarkUnreadable(row, tx);
        if (readable === null) {
          result.unreadable += 1;
          continue;
        }
        const handler = this.handlerFor(readable);
        const message = readable.claim(query.now, handler.policy.leaseForMs);
        await this.repo.update(
          message,
          { status: "pending", attempts: readable.attempts },
          tx,
        );
        claimed.push({ handler, message });
      }
      return claimed;
    });
  }

  private async sendBatch(
    batch: readonly Claimed[],
    result: OutboxDispatchResult,
  ): Promise<void> {
    const byTopic = new Map<string, Claimed[]>();
    for (const claimed of batch) {
      const forTopic = byTopic.get(claimed.message.topic) ?? [];
      forTopic.push(claimed);
      byTopic.set(claimed.message.topic, forTopic);
    }
    await Promise.all(
      [...byTopic.values()].map((forTopic) =>
        runWithConcurrency(
          forTopic,
          forTopic[0]?.handler.policy.concurrency ?? 1,
          async (claimed) => {
            const settled = await this.sendOne(claimed);
            result[settled] += 1;
          },
        ),
      ),
    );
  }

  private async sendOne({ handler, message }: Claimed): Promise<Settled> {
    const startedAt = performance.now();
    const attempt = await this.attempt(handler, message);
    const durationMs = Math.round(performance.now() - startedAt);
    const outcome = attempt.outcome;
    this.logger.info(
      {
        topic: message.topic,
        id: message.id,
        attempt: message.attempts,
        outcome: outcome.kind,
        code: "code" in outcome ? outcome.code : null,
        durationMs,
      },
      "outbox send attempt",
    );
    const next = this.applyOutcome(message, handler, attempt);
    return await getDb().transaction((tx) =>
      this.store(message, next, handler, tx),
    );
  }

  private async attempt(
    handler: AnyOutboxHandler,
    message: OutboxMessage,
  ): Promise<Attempt> {
    try {
      const outcome = await handler.send(message.payload, {
        messageId: message.id,
        attempt: message.attempts,
      });
      return { outcome, errorMessage: null };
    } catch (error: unknown) {
      this.logger.error(
        { err: error, topic: message.topic, id: message.id },
        "outbox handler threw",
      );
      return {
        outcome: { kind: "retry", code: OUTBOX_HANDLER_ERROR_CODE },
        errorMessage: describeError(error),
      };
    }
  }

  private applyOutcome(
    message: OutboxMessage,
    handler: AnyOutboxHandler,
    { outcome, errorMessage }: Attempt,
  ): OutboxMessage {
    const now = this.timeProvider.now();
    switch (outcome.kind) {
      case "sent":
        return message.markSent(
          now,
          this.storableResult(message, handler, outcome),
        );
      case "retry":
        return message.scheduleRetry({
          now,
          code: outcome.code,
          message: errorMessage,
          retryAfterMs: outcome.retryAfterMs,
          policy: handler.policy,
        });
      case "failed":
        return message.markFailed(outcome.code, errorMessage);
      case "cancelled":
        return message.markCancelled(outcome.reason);
      case "unknown":
        return this.applyUnknown(message, handler, outcome.code, now);
    }
  }

  private applyUnknown(
    message: OutboxMessage,
    handler: AnyOutboxHandler,
    code: string,
    now: Date,
  ): OutboxMessage {
    const retryOn = handler.policy.retryOnUnknownOutcome;
    const retriedOnceAlready =
      message.lastErrorCode === OUTBOX_UNKNOWN_OUTCOME_CODE;
    if (retryOn === "never" || (retryOn === "once" && retriedOnceAlready)) {
      return message.markFailed(OUTBOX_UNKNOWN_OUTCOME_CODE, code);
    }
    return message.scheduleRetry({
      now,
      code: OUTBOX_UNKNOWN_OUTCOME_CODE,
      message: code,
      policy: handler.policy,
    });
  }

  private storableResult(
    message: OutboxMessage,
    handler: AnyOutboxHandler,
    outcome: Extract<OutboxSendOutcome<unknown>, { kind: "sent" }>,
  ): unknown {
    const read = handler.result(message.schemaVersion, {
      resultJson: outcome.result,
    });
    if (read.success) return outcome.result;
    this.logger.error(
      { topic: message.topic, id: message.id, reason: read.reason },
      "outbox handler returned a result its reader rejects; storing none",
    );
    return null;
  }

  private async store(
    claimed: OutboxMessage,
    next: OutboxMessage,
    handler: AnyOutboxHandler,
    tx: DbTransaction,
  ): Promise<Settled> {
    const stored = await this.repo.update(
      next,
      { status: claimed.status, attempts: claimed.attempts },
      tx,
    );
    if (!stored) {
      this.logger.warn(
        { topic: claimed.topic, id: claimed.id, attempt: claimed.attempts },
        "outbox outcome not recorded; the message is no longer this claim",
      );
      return "lost";
    }
    switch (next.status) {
      case "sent":
        if (handler.onSent && next.result !== null) {
          await this.runHook(
            next,
            "onSent",
            async (savepoint) => {
              await handler.onSent?.(next, next.result, savepoint);
            },
            tx,
          );
        }
        return "sent";
      case "failed":
        if (handler.onGaveUp) {
          const error = {
            code: next.lastErrorCode ?? OUTBOX_UNKNOWN_OUTCOME_CODE,
            message: next.lastErrorMessage,
          };
          await this.runHook(
            next,
            "onGaveUp",
            async (savepoint) => {
              await handler.onGaveUp?.(next, error, savepoint);
            },
            tx,
          );
        }
        return "failed";
      case "cancelled":
        return "cancelled";
      default:
        return "retrying";
    }
  }

  /** Runs a hook in a savepoint, so one that throws is logged without undoing the recorded outcome. */
  private async runHook(
    message: OutboxMessage,
    hook: "onSent" | "onGaveUp",
    run: (savepoint: DbTransaction) => Promise<void>,
    tx: DbTransaction,
  ): Promise<void> {
    try {
      await tx.transaction(run);
    } catch (error: unknown) {
      this.logger.error(
        { err: error, topic: message.topic, id: message.id, hook },
        "outbox hook failed",
      );
    }
  }

  private async readOrMarkUnreadable(
    row: OutboxLockedRow,
    tx: DbTransaction,
  ): Promise<OutboxMessage | null> {
    if (row.read.success) return row.read.value;
    this.logger.error(
      { id: row.id, reason: row.read.reason },
      "outbox message is unreadable; marking it failed",
    );
    await this.repo.markUnreadable(row.id, row.read.reason, tx);
    return null;
  }

  private handlerFor(message: OutboxMessage): AnyOutboxHandler {
    const handler = this.registry.get(message.topic);
    if (!handler) {
      throw new InvariantViolationError(
        `No outbox handler is registered for ${message.topic}`,
        "OUTBOX_TOPIC_UNKNOWN",
      );
    }
    return handler;
  }
}
