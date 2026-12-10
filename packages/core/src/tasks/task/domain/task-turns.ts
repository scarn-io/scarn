/**
 * A Task's turns: how many times its agent may hand the conversation to a
 * person (`maxTurns`), and what happens when a yield goes past them.
 */
import { CoreValidationError } from "@scarn/core/lib/errors";
import { TASK_ERROR_NAMES } from "./run-error";
import type { TaskRunState } from "./task-state-for-run";

export const MAX_TURNS_EXCEEDED_ERROR_NAME = TASK_ERROR_NAMES.maxTurnsExceeded;

/**
 * A Task's `maxTurns`: its step's `turns.max`, or the pipeline node's
 * override. Null (default mode, a hand-over ends the Task) when the step
 * has no turns; a node can't give a default-mode step turns.
 */
export const taskMaxTurns = (
  stepMaxTurns: number | null,
  nodeMaxTurns?: number,
): number | null =>
  stepMaxTurns === null ? null : (nodeMaxTurns ?? stepMaxTurns);

/**
 * How many more times `task` may hand the conversation to a person: its
 * `maxTurns` minus the turns it has used. Null for a default-mode Task.
 */
export const turnsLeft = (
  task: { maxTurns: number | null },
  continuationRuns: number,
): number | null =>
  task.maxTurns === null ? null : Math.max(0, task.maxTurns - continuationRuns);

/** `maxTurns`, checked to be null or a non-negative integer. */
export const validMaxTurns = (maxTurns: number | null): number | null => {
  if (maxTurns !== null && (!Number.isInteger(maxTurns) || maxTurns < 0)) {
    throw new CoreValidationError(
      "Task maxTurns must be a non-negative integer",
      "TASK_MAX_TURNS_INVALID",
    );
  }
  return maxTurns;
};

/** The failed state of a Task whose run yielded with no turns left. */
export const maxTurnsExceeded = (
  label: string,
  maxTurns: number | null,
): TaskRunState => ({
  status: "failed",
  resultJson: null,
  errorJson: {
    name: MAX_TURNS_EXCEEDED_ERROR_NAME,
    message: `"${label}" can't hand over more than ${String(maxTurns)} times`,
  },
});

/** Why Finish was refused; see `TaskNotFinishableError`. */
export type TaskNotFinishableReason =
  "default_mode" | "result_schema" | "not_paused" | "turn_waiting";

const NOT_FINISHABLE_MESSAGES: Record<TaskNotFinishableReason, string> = {
  default_mode: "it doesn't take turns, so it ends when its agent hands over",
  result_schema: "it ends when its agent submits findings",
  not_paused: "it isn't waiting for a person",
  turn_waiting: "a person's message is waiting for its next turn",
};

/**
 * Finish (decision 23) only ends a paused `turns` Task with no result
 * schema while no turn waits for it (422 `TASK_NOT_FINISHABLE`,
 * `meta.reason`).
 */
export class TaskNotFinishableError extends CoreValidationError {
  constructor(
    task: { id: string; status: string },
    reason: TaskNotFinishableReason,
  ) {
    super(
      `Task ${task.id} can't be finished: ${NOT_FINISHABLE_MESSAGES[reason]}`,
      "TASK_NOT_FINISHABLE",
      { taskId: task.id, status: task.status, reason },
    );
  }
}
