/**
 * The first message of a Chat started by "Ask a question about this". Nothing
 * stored links the Chat to the step, so the context the agent needs (the
 * Task id, the step's name and the branch it committed to) is written above
 * the person's question, with the tools that read it.
 */
import { CONVERSATION_MESSAGE_BODY_MAX_LENGTH } from "@scarn/api/frontend-contracts";

export type AskAboutTaskContext = {
  /** The Task id (not a run id): what `scarn-get-task` reads. */
  taskId: string;
  stepName: string;
  /** The latest run's work branch; `null` when the step committed nothing. */
  workBranch: string | null;
};

export function askAboutTaskHeader({
  taskId,
  stepName,
  workBranch,
}: AskAboutTaskContext): string {
  const branch = workBranch ? `, work branch ${workBranch}` : "";
  return [
    `About Task ${taskId} (${stepName})${branch}.`,
    "Read it with scarn-get-task and scarn-get-task-transcript.",
    "",
    "",
  ].join("\n");
}

/** The longest question that still fits in one message under the header. */
export function askQuestionMaxLength(context: AskAboutTaskContext): number {
  return Math.max(
    0,
    CONVERSATION_MESSAGE_BODY_MAX_LENGTH - askAboutTaskHeader(context).length,
  );
}

export function askAboutTaskMessage({
  question,
  ...context
}: AskAboutTaskContext & { question: string }): string {
  return (
    askAboutTaskHeader(context) +
    question.trim().slice(0, askQuestionMaxLength(context))
  );
}
