import type { Logger } from "@scarn/observability/logging";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { OutboxRepo } from "./outbox-repo";
import {
  outboxRetentionPolicy,
  type PrunableOutboxStatus,
} from "./outbox-retention";

const DEFAULT_BATCH_SIZE = 500;
const DEFAULT_MAX_BATCHES = 50;

export type PruneOutboxDeps = {
  repo: Pick<OutboxRepo, "deleteFinishedBefore">;
  timeProvider: TimeProvider;
  logger?: Logger | undefined;
  /** Messages deleted per statement. Defaults to 500. */
  batchSize?: number | undefined;
  /** Max statements per status per invocation. Defaults to 50. */
  maxBatches?: number | undefined;
};

export type PruneOutboxResult = Record<PrunableOutboxStatus, number> & {
  /** Statements that deleted at least one message. */
  batches: number;
};

/**
 * SCHEDULED maintenance use case: deletes finished outbox messages past
 * their retention (`outbox-retention.ts`), of every topic, in bounded
 * batches of one statement each so a backlog never holds a long
 * transaction. Never touches `pending` or `sending` messages. Idempotent: a
 * second call finds nothing more to delete, and what one call leaves over
 * its batch cap the next day's call takes.
 */
export const pruneOutbox = async (
  deps: PruneOutboxDeps,
): Promise<PruneOutboxResult> => {
  const batchSize = deps.batchSize ?? DEFAULT_BATCH_SIZE;
  const maxBatches = deps.maxBatches ?? DEFAULT_MAX_BATCHES;
  const policy = outboxRetentionPolicy(deps.timeProvider.now());
  const cutoffs: [PrunableOutboxStatus, Date][] = [
    ["sent", policy.sentBefore],
    ["cancelled", policy.cancelledBefore],
    ["failed", policy.failedBefore],
  ];

  const result: PruneOutboxResult = {
    sent: 0,
    cancelled: 0,
    failed: 0,
    batches: 0,
  };
  for (const [status, before] of cutoffs) {
    for (let batch = 0; batch < maxBatches; batch++) {
      const deleted = await deps.repo.deleteFinishedBefore(
        status,
        before,
        batchSize,
      );
      if (deleted === 0) {
        break;
      }
      result[status] += deleted;
      result.batches += 1;
      if (deleted < batchSize) {
        break;
      }
    }
  }

  if (result.batches > 0) {
    deps.logger?.info(result, "Pruned old outbox messages");
  }
  return result;
};
