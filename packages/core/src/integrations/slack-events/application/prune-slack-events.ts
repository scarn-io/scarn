import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { SlackInstallStateNonceStore } from "@scarn/core/integrations/slack-installation/application/slack-installation-repo";
import type { InboundEventRepo } from "../../inbound-events/application/inbound-event-repo";
import {
  INBOUND_EVENT_RETENTION_DAYS,
  pruneInboundEvents,
} from "../../inbound-events/application/prune-inbound-events";

/** How long inbound Slack events are kept, from `received_at`. */
export const SLACK_INBOUND_EVENT_RETENTION_DAYS = INBOUND_EVENT_RETENTION_DAYS;

const DEFAULT_BATCH_SIZE = 500;
const DEFAULT_MAX_BATCHES = 50;

export type PruneSlackEventsDeps = {
  slackInboundEventRepo: Pick<InboundEventRepo, "deleteReceivedBefore">;
  slackInstallStateNonces: Pick<SlackInstallStateNonceStore, "deleteExpired">;
  timeProvider: TimeProvider;
  /** Rows deleted per statement. Defaults to 500. */
  batchSize?: number | undefined;
  /** Max statements per table per invocation. Defaults to 50. */
  maxBatches?: number | undefined;
};

export type PruneSlackEventsResult = {
  events: number;
  nonces: number;
  /** Statements that deleted at least one row. */
  batches: number;
};

/** Source-specific nonce maintenance, independent of shared inbox retention. */
export const pruneSlackInstallStateNonces = async (
  deps: Omit<PruneSlackEventsDeps, "slackInboundEventRepo">,
): Promise<{ nonces: number; batches: number }> => {
  const batchSize = deps.batchSize ?? DEFAULT_BATCH_SIZE;
  const maxBatches = deps.maxBatches ?? DEFAULT_MAX_BATCHES;
  const now = deps.timeProvider.now();
  const result = { nonces: 0, batches: 0 };
  for (let batch = 0; batch < maxBatches; batch++) {
    const deleted = await deps.slackInstallStateNonces.deleteExpired(
      now,
      batchSize,
    );
    if (deleted === 0) break;
    result.nonces += deleted;
    result.batches += 1;
    if (deleted < batchSize) break;
  }
  return result;
};

/** Compatibility wrapper; production prunes the shared inbox across sources. */
export const pruneSlackEvents = async (
  deps: PruneSlackEventsDeps,
): Promise<PruneSlackEventsResult> => {
  const events = await pruneInboundEvents({
    inboundEventRepo: deps.slackInboundEventRepo,
    timeProvider: deps.timeProvider,
    source: "slack",
    batchSize: deps.batchSize,
    maxBatches: deps.maxBatches,
  });
  const nonces = await pruneSlackInstallStateNonces(deps);
  return {
    events: events.events,
    nonces: nonces.nonces,
    batches: events.batches + nonces.batches,
  };
};
