import type { StartingIntegration } from "@scarn/core/common/contracts/started-by";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";

/** How a run started from a Slack mention shows its start. */
export type SlackRunStart = {
  /** The starter: the integration with the thread's channel, permalink and sender. */
  integration: StartingIntegration;
  /**
   * The other `slack.mention` rules (`<automationKey>/<ruleKey>`) the
   * starting mention matched (decision 20); empty when none did or the
   * inbound event was pruned.
   */
  alsoMatched: string[];
};

type SlackStartedRun = {
  id: UuidV7;
  startedBySlackThreadId: UuidV7 | null;
};

/**
 * Reads how runs owned by a Slack thread (`started_by_slack_thread_id`)
 * show their start: the thread's integration, channel and permalink, and,
 * from the mention's inbound event (`started_by_slack_event_id`), its
 * sender and the rules it also matched.
 */
export type SlackRunStartReader = {
  /** The Slack starts of the runs whose thread exists, by run id; one query for all of them. */
  loadByRunIds(
    runIds: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<Map<UuidV7, SlackRunStart>>;
};

/** Loads the runs' Slack starts; no query when none was started from Slack. */
export const loadSlackRunStarts = async (
  runs: readonly SlackStartedRun[],
  reader: SlackRunStartReader,
  dbExecutor: DbExecutor | undefined,
): Promise<ReadonlyMap<UuidV7, SlackRunStart>> => {
  const ids = runs.flatMap((run) => (run.startedBySlackThreadId ? [run.id] : []));
  return ids.length === 0
    ? new Map()
    : await reader.loadByRunIds(ids, dbExecutor);
};
