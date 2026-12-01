import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { taskRuns } from "@scarn/core/lib/db/schema";
import type { TaskRunClaim } from "../application/task-run-repo";
import { effectiveTaskRunStatus } from "../entities/effective-task-run-status";

/** The `task_runs` columns a `TaskRunClaim` is read from; select them alone or in a join. */
export const taskRunClaimColumns = {
  id: taskRuns.id,
  projectId: taskRuns.projectId,
  taskId: taskRuns.taskId,
  status: taskRuns.status,
  claimToken: taskRuns.claimToken,
  claimedByUserId: taskRuns.claimedByUserId,
  leaseExpiresAt: taskRuns.leaseExpiresAt,
  executionDeadlineAt: taskRuns.executionDeadlineAt,
};

type TaskRunClaimRow = Pick<
  typeof taskRuns.$inferSelect,
  keyof typeof taskRunClaimColumns
>;

/** Maps a row of `taskRunClaimColumns`, with liveness evaluated at `evaluatedAt`. */
export const taskRunClaimFromRow = (
  row: TaskRunClaimRow,
  evaluatedAt: Date,
): TaskRunClaim => ({
  id: parseUuidV7(row.id),
  projectId: parseUuidV7(row.projectId),
  taskId: parseUuidV7(row.taskId),
  status: effectiveTaskRunStatus(row, evaluatedAt),
  claimToken: row.claimToken,
  claimedByUserId:
    row.claimedByUserId === null ? null : parseUuidV7(row.claimedByUserId),
  leaseExpiresAt: row.leaseExpiresAt,
  executionDeadlineAt: row.executionDeadlineAt,
});
