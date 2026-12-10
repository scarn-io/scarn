import { TaskNotFinishableError } from "./task-turns";

/**
 * Throws `TaskNotFinishableError` unless `task` is a paused `turns` Task with
 * no result schema. Whether a turn waits is the caller's to check.
 */
export const assertFinishable = (task: {
  id: string;
  maxTurns: number | null;
  resultSchemaJson: unknown;
  status: string;
}): void => {
  const reason =
    task.maxTurns === null
      ? "default_mode"
      : task.resultSchemaJson !== null
        ? "result_schema"
        : task.status === "waiting_for_person"
          ? null
          : "not_paused";
  if (reason !== null) {
    throw new TaskNotFinishableError(task, reason);
  }
};
