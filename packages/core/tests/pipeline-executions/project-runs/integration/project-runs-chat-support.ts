/** Seeds chats (with their conversation and messages) for the Runs list and inbox tests. */
import {
  createUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { BUILT_IN_CHAT_CONFIG } from "@/conversations/chat-config/domain/chat-config";
import { getDb } from "@/lib/db";
import { conversationMessages, conversations } from "@/lib/db/schema";
import type { TaskStatus } from "@/tasks/task/contracts/task-status";
import { at, seedTask } from "./project-runs-test-support";

/** A chat: a Task marked with the built-in chat config, with its conversation and messages. */
export const seedChat = async (input: {
  projectId: UuidV7;
  taskStatus: TaskStatus;
  minute: number;
  createdByUserId: string | null;
  question?: string;
  answer?: string;
}) => {
  const conversationId = createUuidV7();
  await getDb()
    .insert(conversations)
    .values({
      id: conversationId,
      projectId: input.projectId,
      status: "working",
      createdAt: at(input.minute),
      updatedAt: at(input.minute),
    });
  const taskId = await seedTask({
    projectId: input.projectId,
    workItemId: null,
    status: input.taskStatus,
    minute: input.minute,
    startedByUserId: input.createdByUserId,
    conversationId,
    chatConfig: BUILT_IN_CHAT_CONFIG,
  });
  const messages = [
    { kind: "person" as const, body: input.question ?? "How does it work?" },
    ...(input.answer ? [{ kind: "agent" as const, body: input.answer }] : []),
  ];
  for (const [index, message] of messages.entries()) {
    await getDb()
      .insert(conversationMessages)
      .values({
        id: createUuidV7(),
        conversationId,
        authorKind: message.kind,
        authorUserId:
          message.kind === "person" && input.createdByUserId
            ? parseUuidV7(input.createdByUserId)
            : null,
        body: message.body,
        createdAt: new Date(at(input.minute).getTime() + index),
      });
  }
  return { conversationId, taskId };
};
