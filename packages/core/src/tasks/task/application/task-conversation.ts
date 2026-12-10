import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { InvariantViolationError } from "@scarn/core/lib/errors";
import type { ConversationRepo } from "@scarn/core/conversations/conversation/application/conversation-repo";
import {
  ConversationEntity,
} from "@scarn/core/conversations/conversation/domain/conversation-entity";
import type { TaskEntity } from "../domain/task-entity";
import type { TaskRepo } from "./task-repo";

export type TaskConversationDeps = {
  taskRepo: Pick<TaskRepo, "save">;
  conversationRepo: Pick<ConversationRepo, "create" | "lock">;
};

/**
 * `task`'s conversation, locked: the one it's in, or a new `idle` one it
 * joins (saved). Returns the Task with its conversation and the
 * conversation. Must run in a transaction.
 */
export const findOrOpenTaskConversation = async (
  task: TaskEntity,
  deps: TaskConversationDeps,
  now: Date,
  tx: DbExecutor,
): Promise<{ task: TaskEntity; conversation: ConversationEntity }> => {
  if (task.conversationId === null) {
    const conversation = await deps.conversationRepo.create(
      ConversationEntity.start({
        projectId: task.projectId,
        workItemId: task.workItemId,
        now,
      }),
      tx,
    );
    const joined = await deps.taskRepo.save(
      task.withConversation(conversation.id, now),
      tx,
    );
    return { task: joined, conversation };
  }
  const conversation = await deps.conversationRepo.lock(
    task.conversationId,
    tx,
  );
  if (!conversation) {
    throw new InvariantViolationError(
      `Conversation ${task.conversationId} of Task ${task.id} is missing`,
      "TASK_CONVERSATION_MISSING",
    );
  }
  return { task, conversation };
};
