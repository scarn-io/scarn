export const repoConversationStateValues = [
  "queued",
  "running",
  "retry_queued",
  "waiting",
  "failed",
  "ended",
] as const;

export type RepoConversationState =
  (typeof repoConversationStateValues)[number];
