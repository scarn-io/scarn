import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { SlackInstallStateNonceStore } from "@scarn/core/integrations/slack-installation/application/slack-installation-repo";
import type { SlackInboundEventRepo } from "./slack-inbound-event-repo";

/** How long inbound Slack events are kept, from `received_at`. */
export const SLACK_INBOUND_EVENT_RETENTION_DAYS = 30;

const MS_PER_DAY = 24 * 60 * 60 * 1_000;
const DEFAULT_BATCH_SIZE = 500;
const DEFAULT_MAX_BATCHES = 50;

export type PruneSlackEventsDeps = {
  slackInboundEventRepo: Pick<SlackInboundEventRepo, "deleteReceivedBefore">;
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

/**
 * SCHEDULED maintenance use case, run daily beside the scheduled-Task
 * prune: deletes inbound Slack events received more than
 * {@link SLACK_INBOUND_EVENT_RETENTION_DAYS} days ago, in any status, and
 * the expired single-use install-state nonces, in bounded batches of one
 * statement each. Idempotent; what one call leaves over its cap the next
 * takes.
 */
export const pruneSlackEvents = async (
  deps: PruneSlackEventsDeps,
): Promise<PruneSlackEventsResult> => {
  const batchSize = deps.batchSize ?? DEFAULT_BATCH_SIZE;
  const maxBatches = deps.maxBatches ?? DEFAULT_MAX_BATCHES;
  const now = deps.timeProvider.now();
  const eventsBefore = new Date(
    now.getTime() - SLACK_INBOUND_EVENT_RETENTION_DAYS * MS_PER_DAY,
  );
  const result: PruneSlackEventsResult = { events: 0, nonces: 0, batches: 0 };

  const drain = async (deleteBatch: () => Promise<number>): Promise<number> => {
    let total = 0;
    for (let batch = 0; batch < maxBatches; batch++) {
      const deleted = await deleteBatch();
      if (deleted === 0) break;
      total += deleted;
      result.batches += 1;
      if (deleted < batchSize) break;
    }
    return total;
  };

  result.events = await drain(() =>
    deps.slackInboundEventRepo.deleteReceivedBefore(eventsBefore, batchSize),
  );
  result.nonces = await drain(() =>
    deps.slackInstallStateNonces.deleteExpired(now, batchSize),
  );
  return result;
};
