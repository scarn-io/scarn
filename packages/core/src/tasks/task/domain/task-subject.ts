import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { CoreValidationError } from "@scarn/core/lib/errors";

export type TaskSubject = {
  workItemId: UuidV7 | null;
  conversationId: UuidV7 | null;
  startedByScheduleId: UuidV7 | null;
  startedByIntegrationId: UuidV7 | null;
};

const optionalUuidV7 = (value: string | null): UuidV7 | null =>
  value === null ? null : parseUuidV7(value);

/**
 * What a Task is about and who owns it: its work item, else (for a chat
 * Task) its conversation, else (for a scheduled Task) the schedule that
 * started it, else the project integration that started it. A Task has at
 * least one of them, as `tasks` enforces with `tasks_owner_check`. A Task
 * marked a chat (`chatConfig`) has a conversation
 * (`tasks_chat_config_conversation_check`).
 */
export const validTaskSubject = (subject: {
  workItemId: string | null;
  conversationId: string | null;
  startedByScheduleId: string | null;
  startedByIntegrationId?: string | null | undefined;
  chatConfig?: unknown;
}): TaskSubject => {
  const { workItemId, conversationId, startedByScheduleId } = subject;
  const startedByIntegrationId = subject.startedByIntegrationId ?? null;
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
    startedByIntegrationId === null
  ) {
    throw new CoreValidationError(
      "A Task needs a work item, a conversation, a schedule or an integration",
      "TASK_OWNER_REQUIRED",
    );
  }
  return {
    workItemId: optionalUuidV7(workItemId),
    conversationId: optionalUuidV7(conversationId),
    startedByScheduleId: optionalUuidV7(startedByScheduleId),
    startedByIntegrationId: optionalUuidV7(startedByIntegrationId),
  };
};
