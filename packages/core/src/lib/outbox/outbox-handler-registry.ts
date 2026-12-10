import { InvariantViolationError } from "@scarn/core/lib/errors";
import type { AnyOutboxHandler, OutboxHandler } from "./outbox-handler";

/**
 * The outbox handlers by topic. Each context registers its topics in
 * `di.ts`; `lib/outbox` never imports a context. Registering a topic twice
 * throws, so a clash fails at startup rather than at send time.
 */
export class OutboxHandlerRegistry {
  private readonly handlers = new Map<string, AnyOutboxHandler>();

  register<P, R>(handler: OutboxHandler<P, R>): void {
    if (this.handlers.has(handler.topic)) {
      throw new InvariantViolationError(
        `Outbox topic ${handler.topic} is already registered`,
        "OUTBOX_TOPIC_ALREADY_REGISTERED",
      );
    }
    this.handlers.set(handler.topic, handler);
  }

  get(topic: string): AnyOutboxHandler | undefined {
    return this.handlers.get(topic);
  }

  topics(): string[] {
    return [...this.handlers.keys()];
  }
}
