export const taskStatusValues = [
  "waiting_for_concurrency_slot",
  "waiting_for_work",
  "waiting_for_turn",
  "queued",
  "running",
  "waiting_for_person",
  "succeeded",
  "failed",
  "cancelled",
] as const;

export type TaskStatus = (typeof taskStatusValues)[number];
