import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbTransaction } from "@scarn/core/lib/db/db-executor";
import { InvariantViolationError } from "@scarn/core/lib/errors";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { OutboxHandlerRegistry } from "./outbox-handler-registry";
import { currentOutboxKickCollector } from "./outbox-kick-collector";
import { OutboxMessage } from "./outbox-message";
import type { OutboxRepo } from "./outbox-repo";

/** What a use case writes; see `docs/plans/outbox.md` decision 5 for what a payload may hold. */
export type OutboxEnqueueMessage = {
  topic: string;
  dedupeKey: string;
  orderingKey?: string | null | undefined;
  projectId?: UuidV7 | null | undefined;
  payload: unknown;
};

/**
 * Writes outbox messages. `enqueue` takes a `DbTransaction`, never a bare
 * executor, so a message is only ever written alongside the change that
 * causes it; a rolled-back transaction leaves no row and nothing is sent.
 */
export class OutboxWriter {
  constructor(
    private readonly registry: OutboxHandlerRegistry,
    private readonly repo: OutboxRepo,
    private readonly timeProvider: TimeProvider,
  ) {}

  /**
   * Validates the payload with the topic's reader and stores the message.
   * Enqueuing a dedupe key the topic already has is a no-op that returns the
   * existing id. New ids are recorded for the kick after commit.
   */
  async enqueue(
    tx: DbTransaction,
    message: OutboxEnqueueMessage,
  ): Promise<UuidV7> {
    const handler = this.registry.get(message.topic);
    if (!handler) {
      throw new InvariantViolationError(
        `No outbox handler is registered for topic ${message.topic}`,
        "OUTBOX_TOPIC_UNKNOWN",
      );
    }
    const read = handler.payload(handler.schemaVersion, {
      payloadJson: message.payload,
    });
    if (!read.success) {
      throw new InvariantViolationError(
        `Outbox payload for topic ${message.topic} is invalid: ${read.reason}`,
        "OUTBOX_PAYLOAD_INVALID",
      );
    }
    const outboxMessage = OutboxMessage.create({
      topic: message.topic,
      projectId: message.projectId ?? null,
      schemaVersion: handler.schemaVersion,
      payload: message.payload,
      dedupeKey: message.dedupeKey,
      orderingKey: message.orderingKey ?? null,
      now: this.timeProvider.now(),
      maxAgeMs: handler.policy.maxAgeMs,
    });
    const { id, inserted } = await this.repo.insert(outboxMessage, tx);
    if (inserted) {
      currentOutboxKickCollector()?.record(id);
    }
    return id;
  }
}
