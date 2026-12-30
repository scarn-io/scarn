export const CHILD_WORK_ITEM_STATUSES = [
  "needs_person",
  "running",
  "ready",
  "blocked",
  "closed",
] as const;

export type ChildWorkItemStatus = (typeof CHILD_WORK_ITEM_STATUSES)[number];
