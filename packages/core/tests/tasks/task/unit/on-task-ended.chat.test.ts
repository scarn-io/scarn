import { describe, expect, test, vi } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import type { ConversationRepo } from "@/conversations/conversation/application/conversation-repo";
import { ConversationEntity } from "@/conversations/conversation/domain/conversation-entity";
import {
  onTaskEnded,
  type OnTaskEndedDeps,
} from "@/tasks/task/application/on-task-ended";
import { noopSlackThreadReplyPort } from "@/tasks/task/application/slack-thread-reply-port";
import type { TaskRepo } from "@/tasks/task/application/task-repo";
import { TaskEntity, type TaskStatus } from "@/tasks/task/domain/task-entity";
import { fixedTimeProvider } from "tests/utils";
import { LATER, NOW, tx } from "./on-run-ended-fixtures";

const setup = (onWorkItem: boolean, status: TaskStatus) => {
  const projectId = createUuidV7();
  const workItemId = onWorkItem ? createUuidV7() : null;
  const conversation = ConversationEntity.start({
    projectId,
    workItemId,
    now: NOW,
  });
  const task = TaskEntity.create({
    projectId,
    workItemId,
    conversationId: conversation.id,
    kind: "agent",
    prompt: "How does checkout work?",
    status,
    createdAt: NOW,
  });
  const save = vi.fn((next: ConversationEntity) => Promise.resolve(next));
  const deps: OnTaskEndedDeps = {
    taskRepo: {
      listLiveByConversationId: () => Promise.resolve([]),
    } as unknown as TaskRepo,
    grantRequestRepo: {
      findPendingByTaskId: () => Promise.resolve(null),
      save: vi.fn(),
    },
    taskRunRepo: {
      listOutlinesByTaskId: () => Promise.resolve([]),
      clearSessions: () => Promise.resolve(),
      listSavedSessions: () => Promise.resolve([]),
      create: vi.fn(),
    },
    conversationRepo: {
      lock: () => Promise.resolve(conversation),
      save,
      hasPersonMessage: () => Promise.resolve(false),
      findLastAgentMessage: () => Promise.resolve(null),
    } as unknown as ConversationRepo,
    timeProvider: fixedTimeProvider(LATER),
    taskGroup: { ended: vi.fn(() => Promise.resolve()) },
    slackThreadReply: noopSlackThreadReplyPort,
    workNotifier: { enqueued: vi.fn() },
  };
  return { task, deps, save, conversation };
};

describe("onTaskEnded, a Task with a conversation", () => {
  test.concurrent.each([
    [false, "failed"],
    [false, "cancelled"],
    [true, "failed"],
    [true, "succeeded"],
  ] as const)(
    "(on a work item: %p) %s leaves the conversation idle",
    async (onWorkItem, status) => {
      const { task, deps, save } = setup(onWorkItem, status);
      await onTaskEnded(task, null, deps, tx);
      expect(save.mock.calls[0]?.[0].status).toBe("idle");
    },
  );

  test.concurrent(
    "a next turn's undelivered messages keep it queued",
    async () => {
      const { task, deps, save, conversation } = setup(false, "failed");
      deps.conversationRepo.lock = () =>
        Promise.resolve(conversation.acceptPersonMessage(NOW));
      await onTaskEnded(task, null, deps, tx);
      expect(save.mock.calls[0]?.[0].status).toBe("queued");
    },
  );
});
