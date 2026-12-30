export const WORK_ITEM_CLOSE_REASONS = [
  "completed",
  "out_of_scope",
  "superseded",
] as const;

export type WorkItemCloseReason = (typeof WORK_ITEM_CLOSE_REASONS)[number];
