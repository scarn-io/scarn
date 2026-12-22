import { eq } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { taskRuns, tasks } from "@scarn/core/lib/db/schema";
import { PersistenceError } from "@scarn/core/lib/errors";
import { readStoredTaskGrants } from "@scarn/core/tasks/task/contracts/task-stored";
import type { TaskRunWorkItemAccess } from "../application/task-run-repo";
import { effectiveTaskRunStatus } from "../domain/task-run-entity";

/**
 * Reads what a run's work-item calls are checked against in one query: the
 * run's claim columns joined to its Task's kind, grants and work item, and
 * nothing else from either row.
 */
export const loadTaskRunWorkItemAccess = async (
  db: DbExecutor,
  id: UuidV7,
  evaluatedAt: Date,
): Promise<TaskRunWorkItemAccess | null> => {
  const [row] = await db
    .select({
      id: taskRuns.id,
      projectId: taskRuns.projectId,
      status: taskRuns.status,
      claimToken: taskRuns.claimToken,
      claimedByUserId: taskRuns.claimedByUserId,
      leaseExpiresAt: taskRuns.leaseExpiresAt,
      executionDeadlineAt: taskRuns.executionDeadlineAt,
      taskId: tasks.id,
      taskProjectId: tasks.projectId,
      taskWorkItemId: tasks.workItemId,
      taskConversationId: tasks.conversationId,
      taskPipelineRunId: tasks.pipelineRunId,
      kind: tasks.kind,
      grants: tasks.grants,
      schemaVersion: tasks.schemaVersion,
    })
    .from(taskRuns)
    .innerJoin(tasks, eq(tasks.id, taskRuns.taskId))
    .where(eq(taskRuns.id, id))
    .limit(1);
  if (!row) {
    return null;
  }
  const grants = readStoredTaskGrants(row.schemaVersion, {
    grants: row.grants,
  });
  if (!grants.success) {
    throw new PersistenceError(
      `Task ${row.taskId} is unreadable: ${grants.reason}`,
      "TASK_ROW_UNREADABLE",
    );
  }
  return {
    run: {
      id: parseUuidV7(row.id),
      projectId: parseUuidV7(row.projectId),
      status: effectiveTaskRunStatus(row, evaluatedAt),
      claimToken: row.claimToken,
      claimedByUserId:
        row.claimedByUserId === null ? null : parseUuidV7(row.claimedByUserId),
      leaseExpiresAt: row.leaseExpiresAt,
    },
    task: {
      id: parseUuidV7(row.taskId),
      projectId: parseUuidV7(row.taskProjectId),
      workItemId:
        row.taskWorkItemId === null ? null : parseUuidV7(row.taskWorkItemId),
      conversationId:
        row.taskConversationId === null
          ? null
          : parseUuidV7(row.taskConversationId),
      pipelineRunId:
        row.taskPipelineRunId === null
          ? null
          : parseUuidV7(row.taskPipelineRunId),
      kind: row.kind,
      grants: grants.value.grants,
    },
  };
};
