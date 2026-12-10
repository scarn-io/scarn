import type {
  NewTaskRunProps,
  TaskEntity,
} from "@/tasks/task/domain/task-entity";
import type { TaskRunEntity } from "@/tasks/task-run/domain/task-run-entity";

/** How the last run of an `nthRun` sequence follows the one before it. */
export type NthRunStep = "retry" | "nextTurn";

/**
 * The `position`th run of `task`, built through its constructors: the first
 * is `startRun`, the ones between are retries, and the last is a retry or,
 * for `nextTurn`, the next turn.
 */
export const nthRun = (
  task: TaskEntity,
  position: number,
  last: NthRunStep,
  props: NewTaskRunProps,
): TaskRunEntity => {
  let run = task.startRun(props);
  for (let next = 2; next <= position; next += 1) {
    run =
      next === position && last === "nextTurn"
        ? task.nextTurn(run, props)
        : task.retry(run, props);
  }
  return run;
};
