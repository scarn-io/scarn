import { eq } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { tasks } from "@scarn/core/lib/db/schema";
import { PersistenceError } from "@scarn/core/lib/errors";
import type { TaskRunFacts } from "../application/task-repo";
import { readStoredTaskRunFacts } from "../contracts/task-stored";
import type { Logger } from "@scarn/observability/logging";
import { connectorImportStatement } from "@scarn/core/common/contracts/removed-environment-connectors";

const optionalUuid = (value: string | null): UuidV7 | null =>
  value === null ? null : parseUuidV7(value);

const warnDroppedExtraConnectors = (
  taskId: string,
  connectorIds: readonly string[],
  logger: Logger,
) => {
  if (connectorIds.length === 0) return;
  logger.warn(
    { taskId, connectorIds },
    `Task ${taskId} adds extra connectors (${connectorIds.join(", ")}), which were removed and are ignored; mount them in the step's \`connectors\` with \`${connectorImportStatement(connectorIds)}\`, or connect them to the project`,
  );
};

/**
 * Reads what a Task contributes to its runs' worker context in one query
 * over `tasks`, taking only those columns and reading its grants and chat
 * config through `readStoredTaskRunFacts`. A Task created before extra
 * connectors were removed may still name some; they are no longer applied,
 * and each load logs a warning naming what replaces them.
 */
export const loadTaskRunFacts = async (
  db: DbExecutor,
  id: UuidV7,
  logger: Logger,
): Promise<TaskRunFacts | null> => {
  const [row] = await db
    .select({
      id: tasks.id,
      workItemId: tasks.workItemId,
      stepDefinitionId: tasks.stepDefinitionId,
      conversationId: tasks.conversationId,
      previousTaskId: tasks.previousTaskId,
      startedByScheduleId: tasks.startedByScheduleId,
      grants: tasks.grants,
      grantRequests: tasks.grantRequests,
      maxTurns: tasks.maxTurns,
      environmentSelectionJson: tasks.environmentSelectionJson,
      chatConfigJson: tasks.chatConfigJson,
      schemaVersion: tasks.schemaVersion,
    })
    .from(tasks)
    .where(eq(tasks.id, id))
    .limit(1);
  if (!row) {
    return null;
  }
  const read = readStoredTaskRunFacts(row.schemaVersion, row);
  if (!read.success) {
    throw new PersistenceError(
      `Task ${row.id} is unreadable: ${read.reason}`,
      "TASK_ROW_UNREADABLE",
    );
  }
  warnDroppedExtraConnectors(
    row.id,
    read.value.droppedExtraConnectorIds,
    logger,
  );
  return {
    id: parseUuidV7(row.id),
    workItemId: optionalUuid(row.workItemId),
    stepDefinitionId: optionalUuid(row.stepDefinitionId),
    conversationId: optionalUuid(row.conversationId),
    previousTaskId: optionalUuid(row.previousTaskId),
    startedByScheduleId: optionalUuid(row.startedByScheduleId),
    grants: read.value.grants,
    grantRequests: row.grantRequests,
    maxTurns: row.maxTurns,
    chatConfig: read.value.chatConfig,
  };
};
