/**
 * How long finished outbox messages are kept (docs/plans/outbox.md, decision
 * 13). A daily prune deletes `sent` and `cancelled` messages after
 * {@link OUTBOX_SENT_RETENTION_DAYS} days and `failed` ones after
 * {@link OUTBOX_FAILED_RETENTION_DAYS}, so failures stay debuggable longer.
 * Topics can't keep them longer. `pending` and `sending` messages are never
 * pruned.
 *
 * A `sent` message's age runs from `sent_at`. A `failed` or `cancelled`
 * message has no finish time, so its age runs from `next_attempt_at`: the
 * time of its last attempt, or its creation if it was never attempted.
 */
export const OUTBOX_SENT_RETENTION_DAYS = 7;
export const OUTBOX_FAILED_RETENTION_DAYS = 30;

const MS_PER_DAY = 24 * 60 * 60 * 1_000;

export type OutboxRetentionPolicy = {
  /** `sent` messages sent before this are pruned. */
  sentBefore: Date;
  /** `cancelled` messages last due before this are pruned. */
  cancelledBefore: Date;
  /** `failed` messages last due before this are pruned. */
  failedBefore: Date;
};

export const outboxRetentionPolicy = (now: Date): OutboxRetentionPolicy => {
  const daysAgo = (days: number) => new Date(now.getTime() - days * MS_PER_DAY);
  return {
    sentBefore: daysAgo(OUTBOX_SENT_RETENTION_DAYS),
    cancelledBefore: daysAgo(OUTBOX_SENT_RETENTION_DAYS),
    failedBefore: daysAgo(OUTBOX_FAILED_RETENTION_DAYS),
  };
};

/** The finished statuses the prune deletes. */
export type PrunableOutboxStatus = "sent" | "cancelled" | "failed";
