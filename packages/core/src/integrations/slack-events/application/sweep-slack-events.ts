import {
  processSlackEvent,
  type ProcessSlackEventDeps,
} from "./process-slack-event";

/** Events still `received` this long after arriving count as lost. */
export const SLACK_EVENT_SWEEP_AFTER_MS = 2 * 60 * 1000;

export type SweepSlackEventsResult = {
  found: number;
  processed: number;
  skipped: number;
};

/**
 * Re-processes events still `received` 2 minutes after they arrived: the
 * background task that should have processed them was lost (a cold-start
 * kill, a crash). Each is claimed as in {@link processSlackEvent}, so a
 * sweep racing a late background task processes the event once.
 */
export const sweepSlackEvents = async (
  input: { limit: number },
  deps: ProcessSlackEventDeps,
): Promise<SweepSlackEventsResult> => {
  const before = new Date(
    deps.timeProvider.now().getTime() - SLACK_EVENT_SWEEP_AFTER_MS,
  );
  const ids = await deps.slackInboundEventRepo.listStaleReceivedIds(
    before,
    input.limit,
  );
  let processed = 0;
  for (const id of ids) {
    const result = await processSlackEvent(id, deps);
    if (result !== "skipped") processed += 1;
  }
  return { found: ids.length, processed, skipped: ids.length - processed };
};
