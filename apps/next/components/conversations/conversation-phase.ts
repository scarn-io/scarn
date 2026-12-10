import type { ConversationContract } from "@scarn/api/frontend-contracts";

/**
 * Where a conversation stands for the people in it: the agent is thinking,
 * a reply waits for its next turn, the agent waits on people, or its latest
 * Task ended.
 */
export type ConversationPhase =
  "thinking" | "reply_queued" | "waiting" | "ended";

const ENDED_TASK_STATUSES = new Set<string>([
  "succeeded",
  "failed",
  "cancelled",
]);

/**
 * The phase from the conversation's status and its latest Task: ended when
 * that Task ended (or there is none), a queued reply while the conversation
 * is `queued`, waiting when the Task is `waiting_for_person`, and thinking
 * otherwise.
 */
export const conversationPhase = (
  conversation: Pick<ConversationContract, "status" | "latestTaskStatus">,
): ConversationPhase => {
  const { status, latestTaskStatus } = conversation;
  if (latestTaskStatus === null || ENDED_TASK_STATUSES.has(latestTaskStatus)) {
    return "ended";
  }
  if (status === "queued") return "reply_queued";
  return latestTaskStatus === "waiting_for_person" ? "waiting" : "thinking";
};
