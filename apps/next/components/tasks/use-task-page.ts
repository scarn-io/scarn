"use client";

import type {
  ConversationContract,
  TaskRunSummaryContract,
} from "@scarn/api/frontend-contracts";
import { chatReplyBlockedReason } from "@/components/conversations/chat-status";
import { acceptsReplies } from "@/components/conversations/conversation-panel";
import {
  useConversation,
  type ConversationData,
} from "@/components/conversations/use-conversation";
import { useProjectPath } from "@/components/project-route-context";
import { startedByText } from "@/components/runs/run-row-parts";
import { taskRunPath } from "@/components/runs/task-run-path";
import type { TaskDetail } from "./task-api";
import { useTask } from "./use-task";

/**
 * Where a reply to a Task goes:
 * - `step`: a pipeline step's Task; replies (and "Retry with steering") go
 *   through the step page at `href`, which keeps the rerun rules.
 * - `chat`: a conversation with a `state`; the reply box, closed with
 *   `blockedReason` by that `state` and its `capabilities`.
 * - `conversation`: a work-item Task's conversation; the reply box shows
 *   while it `acceptsReplies`. It has no `state`, so its raw status gates it.
 * - `none`: no conversation (or it isn't read yet), so no reply area.
 */
export type ReplyTarget =
  | { kind: "step"; href: string }
  | { kind: "chat"; blockedReason: string | null }
  | { kind: "conversation"; acceptsReplies: boolean }
  | { kind: "none" };

export function replyTargetFor(
  task: Pick<TaskDetail, "pipelineRunId" | "conversationId">,
  conversation: ConversationContract | null,
  stepHref: string | null,
): ReplyTarget {
  if (task.pipelineRunId && stepHref) return { kind: "step", href: stepHref };
  if (!task.conversationId || !conversation) return { kind: "none" };
  if (conversation.state) {
    return {
      kind: "chat",
      blockedReason: chatReplyBlockedReason(conversation),
    };
  }
  return { kind: "conversation", acceptsReplies: acceptsReplies(conversation) };
}

/**
 * Who started the Task, from the viewer's side: "you" for their own. A
 * pipeline step's Task carries its run's starter; one with none reads
 * "Pipeline".
 */
export function taskStartedByText(
  task: Pick<TaskDetail, "startedBy" | "pipelineRunId">,
  viewerUserId: string | null,
): string {
  if (task.startedBy.kind === "system" && task.pipelineRunId) {
    return "Pipeline";
  }
  return startedByText(task.startedBy, viewerUserId);
}

export type TaskPageData = {
  task: TaskDetail;
  runs: TaskRunSummaryContract[];
  /** Reads the Task and its runs again now. */
  reload: () => void;
  /** The Task's conversation; reads nothing when it has none. */
  conversation: ConversationData;
  /** The pipeline run's step this Task ran for; `null` for a standalone Task. */
  stepHref: string | null;
  reply: ReplyTarget;
};

export type TaskPageState =
  | { status: "loading" | "not-found" }
  | { status: "error"; message: string }
  | ({ status: "ready" } & TaskPageData);

/**
 * Everything the Task page reads: the Task and its runs, its conversation
 * (re-reading the Task when a conversation action succeeds), the step it ran
 * for and where a reply goes.
 */
export function useTaskPage(taskId: string, projectId: string): TaskPageState {
  const projectPath = useProjectPath();
  const state = useTask(taskId, projectId);
  const task = state.status === "ready" ? state.task : null;
  const conversation = useConversation(task?.conversationId ?? null, {
    onChanged: state.reload,
  });

  if (state.status === "loading" || state.status === "not-found") {
    return { status: state.status };
  }
  if (state.status === "error") {
    return { status: "error", message: state.message };
  }
  const stepHref = state.task.pipelineRunId
    ? taskRunPath(projectPath, state.task)
    : null;
  return {
    status: "ready",
    task: state.task,
    runs: state.runs,
    reload: state.reload,
    conversation,
    stepHref,
    reply: replyTargetFor(state.task, conversation.conversation, stepHref),
  };
}
