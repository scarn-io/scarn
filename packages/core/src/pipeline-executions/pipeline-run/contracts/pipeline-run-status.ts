/**
 * Stored run statuses. `active` and `waiting` are open; the rest are
 * terminal. Queued/running are derived when reading (see
 * `derive-pipeline-run-display-status.ts`).
 */
export const pipelineRunStatusValues = [
  "active",
  "waiting",
  "succeeded",
  "failed",
  "cancelled",
] as const;

export type PipelineRunStatus = (typeof pipelineRunStatusValues)[number];
