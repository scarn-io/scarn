import type { TaskRunStatus } from "../contracts/task-run-terms";

/**
 * A run's caller-facing status: `timeout` or `abandoned` for a `running` run
 * whose execution deadline or lease has passed at `evaluatedAt` (timeout
 * wins ties), else the persisted status.
 */
export const effectiveTaskRunStatus = (
  run: {
    status: TaskRunStatus;
    leaseExpiresAt: Date | null | undefined;
    executionDeadlineAt: Date | null | undefined;
  },
  evaluatedAt: Date,
): TaskRunStatus => {
  if (run.status !== "running") {
    return run.status;
  }
  if (
    run.executionDeadlineAt &&
    run.executionDeadlineAt.getTime() <= evaluatedAt.getTime()
  ) {
    return "timeout";
  }
  if (
    run.leaseExpiresAt &&
    run.leaseExpiresAt.getTime() <= evaluatedAt.getTime()
  ) {
    return "abandoned";
  }
  return "running";
};
