import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { InboundEventRepo } from "./inbound-event-repo";

export const INBOUND_EVENT_RETENTION_DAYS = 30;

/** Bounded shared retention; omitting source prunes every provider's inbox. */
export const pruneInboundEvents = async (deps: {
  inboundEventRepo: Pick<InboundEventRepo, "deleteReceivedBefore">;
  timeProvider: TimeProvider;
  source?: string;
  batchSize?: number | undefined;
  maxBatches?: number | undefined;
}): Promise<{ events: number; batches: number }> => {
  const batchSize = deps.batchSize ?? 500;
  const maxBatches = deps.maxBatches ?? 50;
  const before = new Date(
    deps.timeProvider.now().getTime() -
      INBOUND_EVENT_RETENTION_DAYS * 24 * 60 * 60 * 1_000,
  );
  const result = { events: 0, batches: 0 };
  for (let batch = 0; batch < maxBatches; batch++) {
    const deleted = await deps.inboundEventRepo.deleteReceivedBefore(
      before,
      batchSize,
      undefined,
      deps.source,
    );
    if (deleted === 0) break;
    result.events += deleted;
    result.batches += 1;
    if (deleted < batchSize) break;
  }
  return result;
};
