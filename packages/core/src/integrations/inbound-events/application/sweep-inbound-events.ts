import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { InboundEventRepo } from "./inbound-event-repo";

export const INBOUND_EVENT_SWEEP_AFTER_MS = 2 * 60 * 1000;

export type InboundEventSweepSource = {
  source: string;
  process(id: UuidV7): Promise<string>;
};

export type SweepInboundEventsResult = {
  found: number;
  processed: number;
  skipped: number;
};

/** One bounded sweep across the registered source processors. */
export const sweepInboundEvents = async (
  input: { limit: number },
  deps: {
    inboundEventRepo: Pick<InboundEventRepo, "listStaleReceivedIds">;
    sources: readonly InboundEventSweepSource[];
    timeProvider: TimeProvider;
  },
): Promise<SweepInboundEventsResult> => {
  const result = { found: 0, processed: 0, skipped: 0 };
  const before = new Date(
    deps.timeProvider.now().getTime() - INBOUND_EVENT_SWEEP_AFTER_MS,
  );
  for (const source of deps.sources) {
    const remaining = input.limit - result.found;
    if (remaining <= 0) break;
    const ids = await deps.inboundEventRepo.listStaleReceivedIds(
      before,
      remaining,
      undefined,
      source.source,
    );
    result.found += ids.length;
    for (const id of ids) {
      if (await source.process(id) === "skipped") result.skipped += 1;
      else result.processed += 1;
    }
  }
  return result;
};
