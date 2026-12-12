import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { CoreValidationError } from "@scarn/core/lib/errors";

export type TaskSubject = {
  workItemId: UuidV7 | null;
  conversationId: UuidV7 | null;
  startedByScheduleId: UuidV7 | null;
  startedByEventRuleId: UuidV7 | null;
  startedByIntegrationId: UuidV7 | null;
  pipelineRunId: UuidV7 | null;
  startedByUserId: UuidV7 | null;
  startedByAutomationId: UuidV7 | null;
};

const optionalUuidV7 = (value: string | null): UuidV7 | null =>
  value === null ? null : parseUuidV7(value);

/**
 * What a Task is about and who owns it: its work item, else (for a chat
 * Task) its conversation, else (for a scheduled Task) the schedule that
 * started it, else its event rule, else the project integration that
 * started it, else (for a pipeline step Task) its run. A step Task on a run with a work item has
 * both. A Task has at least one of them, as `tasks` enforces with `tasks_owner_check`. A Task
 * marked a chat (`chatConfig`) has a conversation
 * (`tasks_chat_config_conversation_check`). Also parses the user and
 * automation that started it, which don't own it.
 */
export const validTaskSubject = (subject: {
  workItemId: string | null;
  conversationId: string | null;
  startedByScheduleId: string | null;
  startedByEventRuleId?: string | null | undefined;
  startedByIntegrationId?: string | null | undefined;
  pipelineRunId?: string | null | undefined;
  startedByUserId?: string | null | undefined;
  startedByAutomationId?: string | null | undefined;
  chatConfig?: unknown;
}): TaskSubject => {
  const { workItemId, conversationId, startedByScheduleId } = subject;
  const startedByIntegrationId = subject.startedByIntegrationId ?? null;
  const startedByEventRuleId = subject.startedByEventRuleId ?? null;
  const pipelineRunId = subject.pipelineRunId ?? null;
  if ((subject.chatConfig ?? null) !== null && conversationId === null) {
    throw new CoreValidationError(
      "A chat Task must have a conversation",
      "TASK_CHAT_WITHOUT_CONVERSATION",
    );
  }
  if (
    workItemId === null &&
    conversationId === null &&
    startedByScheduleId === null &&
    startedByEventRuleId === null &&
    startedByIntegrationId === null &&
    pipelineRunId === null
  ) {
    throw new CoreValidationError(
      "A Task needs a work item, a conversation, a schedule, an event rule, an integration or a pipeline run",
      "TASK_OWNER_REQUIRED",
    );
  }
  return {
    workItemId: optionalUuidV7(workItemId),
    conversationId: optionalUuidV7(conversationId),
    startedByScheduleId: optionalUuidV7(startedByScheduleId),
    startedByEventRuleId: optionalUuidV7(startedByEventRuleId),
    startedByIntegrationId: optionalUuidV7(startedByIntegrationId),
    pipelineRunId: optionalUuidV7(pipelineRunId),
    startedByUserId: optionalUuidV7(subject.startedByUserId ?? null),
    startedByAutomationId: optionalUuidV7(
      subject.startedByAutomationId ?? null,
    ),
  };
};
