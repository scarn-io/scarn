import { AsyncLocalStorage } from "node:async_hooks";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";

/**
 * Collects the ids of outbox messages enqueued while a request (or other
 * unit of work) runs, so the code that owns the transaction can kick them
 * after it commits instead of waiting for the sweep (decision 11). Outside a
 * collector scope ids aren't recorded; the sweep still sends them.
 */
export class OutboxKickCollector {
  private readonly ids = new Set<UuidV7>();

  record(id: UuidV7): void {
    this.ids.add(id);
  }

  /** Returns the recorded ids and forgets them. */
  take(): UuidV7[] {
    const ids = [...this.ids];
    this.ids.clear();
    return ids;
  }
}

const collectorStorage = new AsyncLocalStorage<OutboxKickCollector>();

/** Runs `fn` with a fresh collector receiving every id enqueued while it runs. */
export const runWithOutboxKickCollector = <T>(
  fn: (collector: OutboxKickCollector) => T,
): T => {
  const collector = new OutboxKickCollector();
  return collectorStorage.run(collector, () => fn(collector));
};

export const currentOutboxKickCollector = (): OutboxKickCollector | undefined =>
  collectorStorage.getStore();
