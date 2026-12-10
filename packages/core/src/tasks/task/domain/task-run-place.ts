/**
 * Where a new run sits among its Task's runs: attempt _n_ of turn _m_. A
 * reply starts the next turn at attempt 1; a retry is the same turn's next
 * attempt.
 */
import type { TaskRunEntity } from "@scarn/core/tasks/task-run/domain/task-run-entity";
import type { TaskRunPlace } from "./task-instructions";

export const firstRunPlace: TaskRunPlace = { turn: 1, attempt: 1 };

export const nextTurnPlace = (
  after: Pick<TaskRunEntity, "turn">,
): TaskRunPlace => ({ turn: after.turn + 1, attempt: 1 });

type RunPlace = Pick<TaskRunEntity, "turn" | "attempt">;

/** Orders a Task's runs oldest first: by turn, then attempt. */
export const compareRunPlace = (a: RunPlace, b: RunPlace): number =>
  a.turn - b.turn || a.attempt - b.attempt;

/** Whether `a` comes after `b` among its Task's runs. */
export const isLaterRun = (a: RunPlace, b: RunPlace): boolean =>
  compareRunPlace(a, b) > 0;

export const retryPlace = (
  failed: Pick<TaskRunEntity, "turn" | "attempt">,
): TaskRunPlace => ({ turn: failed.turn, attempt: failed.attempt + 1 });
