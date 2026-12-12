import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { tasks } from "@scarn/core/lib/db/schema";
import type { StoredReadResult } from "@scarn/core/lib/db/stored-json";
import { PersistenceError } from "@scarn/core/lib/errors";
import { toStoredTaskEnvironmentSelection } from "../contracts/task-environment-selection-contracts";
import {
  CURRENT_TASK_SCHEMA_VERSION,
  readStoredTask,
} from "../contracts/task-stored";
import { TaskEntity } from "../domain/task-entity";

/** Maps a `TaskEntity` to and from its `tasks` row. */

export type TaskRow = typeof tasks.$inferSelect;

const optionalUuid = (value: string | null): UuidV7 | null =>
  value === null ? null : parseUuidV7(value);

export const toRow = (task: TaskEntity) => {
  const { environmentSelection, heldWorkItemChanges, chatConfig, ...props } =
    task.toJSON();
  return {
    ...props,
    heldWorkItemChangesJson: heldWorkItemChanges,
    chatConfigJson: chatConfig ?? null,
    environmentSelectionJson:
      toStoredTaskEnvironmentSelection(environmentSelection),
    schemaVersion: CURRENT_TASK_SCHEMA_VERSION,
  };
};

/**
 * Reads a `tasks` row through `readStoredTask`, or explains why it is
 * unreadable. Bulk reads skip an unreadable row (`readRowsSkippingUnreadable`);
 * single reads throw `TASK_ROW_UNREADABLE` (`taskRowToEntity`).
 */
export const readTaskRow = (row: TaskRow): StoredReadResult<TaskEntity> => {
  const read = readStoredTask(row.schemaVersion, row);
  if (!read.success) {
    return read;
  }
  const stored = read.value;
  return {
    success: true,
    value: TaskEntity.rehydrate({
      id: parseUuidV7(row.id),
      projectId: parseUuidV7(row.projectId),
      workItemId: optionalUuid(row.workItemId),
      stepDefinitionId: optionalUuid(row.stepDefinitionId),
      kind: row.kind,
      name: row.name,
      prompt: row.prompt,
      entrypointJson: stored.entrypointJson,
      toolCallJson: stored.toolCallJson,
      resultSchemaJson: stored.resultSchemaJson,
      taskExecutionConfigId: optionalUuid(row.taskExecutionConfigId),
      environmentSelection: stored.environmentSelection,
      inputJson: stored.inputJson,
      retryJson: stored.retryJson,
      grants: stored.grants,
      grantRequests: row.grantRequests,
      heldWorkItemChanges: stored.heldWorkItemChanges,
      maxTurns: row.maxTurns,
      logArchive: row.logArchive,
      heartbeatSeconds: row.heartbeatSeconds,
      executionTimeoutSeconds: row.executionTimeoutSeconds,
      status: row.status,
      resultJson: stored.resultJson,
      errorJson: stored.errorJson,
      startedByUserId: optionalUuid(row.startedByUserId),
      startedByAutomationId: optionalUuid(row.startedByAutomationId),
      startedByIntegrationId: optionalUuid(row.startedByIntegrationId),
      previousTaskId: optionalUuid(row.previousTaskId),
      conversationId: optionalUuid(row.conversationId),
      startedByScheduleId: optionalUuid(row.startedByScheduleId),
      startedByEventRuleId: optionalUuid(row.startedByEventRuleId),
      scheduledFor: row.scheduledFor,
      pipelineRunId: optionalUuid(row.pipelineRunId),
      chatConfig: stored.chatConfig,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }),
  };
};

export const taskRowToEntity = (row: TaskRow): TaskEntity => {
  const read = readTaskRow(row);
  if (!read.success) {
    throw new PersistenceError(
      `Task ${row.id} is unreadable: ${read.reason}`,
      "TASK_ROW_UNREADABLE",
    );
  }
  return read.value;
};

/** The log fields that identify a skipped task row. */
export const describeTaskRow = (row: TaskRow) => ({
  table: "tasks",
  taskId: row.id,
  projectId: row.projectId,
});
