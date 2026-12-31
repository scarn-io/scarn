import type {
  NodeVisitContract,
  PipelineExecutionContract,
} from "@scarn/api/frontend-contracts";

/**
 * When the conversation of a visit shown in attempt `number` passes to a later
 * one: the start of the first that continues it in a visit of its own (a
 * steer, or a keyed step run again). `null` when none does: a plain re-run
 * leaves a follow-up running, and its reply belongs to the attempt shown.
 */
export function conversationCutOff(
  run: Pick<PipelineExecutionContract, "attempts" | "visits">,
  number: number,
  visit: Pick<NodeVisitContract, "conversationId"> | null,
): string | null {
  const conversationId = visit?.conversationId ?? null;
  if (conversationId === null) return null;
  const next = run.attempts.find(
    (attempt) =>
      attempt.number > number &&
      run.visits.some(
        (other) =>
          other.attemptNumber === attempt.number &&
          other.conversationId === conversationId,
      ),
  );
  return next?.startedAt ?? null;
}

/**
 * The messages sent before `nextStartedAt`, the start of the next attempt
 * that continues the conversation (`null` keeps them all). A steered visit
 * continues its conversation in the next attempt, and the steer message that
 * starts an attempt carries that attempt's own start time, so a message at
 * the boundary belongs to the next attempt.
 */
export function messagesBefore<T extends { createdAt: string }>(
  messages: readonly T[],
  nextStartedAt: string | null,
): T[] {
  if (nextStartedAt === null) return [...messages];
  const boundary = Date.parse(nextStartedAt);
  return messages.filter((message) => Date.parse(message.createdAt) < boundary);
}
