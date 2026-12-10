import type { Logger } from "@scarn/observability/logging";
import type { OutboxRepo } from "./outbox-repo";

/**
 * Decision 14's sweep metrics: one `outbox pending` line per topic with
 * pending messages, giving how many are pending, how many are due, and the
 * age of the oldest. Best effort: a failed query is logged and swallowed so
 * it never stops a sweep.
 */
export const logOutboxPending = async (
  deps: {
    repo: Pick<OutboxRepo, "summarizePending">;
    logger: Logger;
  },
  topics: readonly string[],
  now: Date,
): Promise<void> => {
  try {
    const summaries = await deps.repo.summarizePending(topics, now);
    for (const summary of summaries) {
      deps.logger.info(
        {
          topic: summary.topic,
          pending: summary.pending,
          due: summary.due,
          oldestPendingAgeMs: Math.max(
            0,
            now.getTime() - summary.oldestCreatedAt.getTime(),
          ),
        },
        "outbox pending",
      );
    }
  } catch (error: unknown) {
    deps.logger.warn({ err: error }, "outbox pending summary failed");
  }
};
