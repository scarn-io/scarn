"use client";

import { useMemo } from "react";
import type {
  ConversationContract,
  TaskRunSummaryContract,
} from "@scarn/api/frontend-contracts";
import {
  useConversation,
  type ConversationData,
} from "@/components/conversations/use-conversation";
import {
  useHasProjectPermission,
  useProjectPath,
} from "@/components/project-route-context";
import { startedByText } from "@/components/runs/run-row-parts";
import { taskRunPath } from "@/components/runs/task-run-path";
import type { StepThreadRun } from "@/components/executions/step-thread-model";
import type { TaskDetail } from "./task-api";
import { taskControlsFor, type TaskControls } from "./task-controls-model";
import { conversationThreadRuns } from "./task-runs";
import { useConversationTaskRuns } from "./use-conversation-task-runs";
import { useTask } from "./use-task";

/**
 * Where a reply to a Task goes. The composer shows whatever the
 * conversation's state (decision 15: a message joins or starts the next
 * turn), pipeline step Tasks included:
 * - `chat`: a conversation with a `state` (a repo chat).
 * - `conversation`: any other Task's conversation.
 * - `none`: no conversation yet (or it isn't read yet), so no composer. A
 *   step Task gets one the first time it hands over or is steered.
 */
export type ReplyTarget =
  { kind: "chat" } | { kind: "conversation" } | { kind: "none" };

export function replyTargetFor(
  task: Pick<TaskDetail, "conversationId">,
  conversation: ConversationContract | null,
): ReplyTarget {
  if (!task.conversationId || !conversation) return { kind: "none" };
  return conversation.state ? { kind: "chat" } : { kind: "conversation" };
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
  controls: TaskControls;
  /** The runs of the Task the controls act on, oldest first; empty until read. */
  latestRuns: readonly TaskRunSummaryContract[];
  /** The conversation's runs, every Task's, as one thread (`conversationThreadRuns`). */
  threadRuns: StepThreadRun[];
};

export type TaskPageState =
  | { status: "loading" | "not-found" }
  | { status: "error"; message: string }
  | ({ status: "ready" } & TaskPageData);

/**
 * Everything the Task page reads: the Task and its runs, its conversation
 * (re-reading the Task when a conversation action succeeds) with the runs
 * of its other Tasks, the step it ran for, where a reply goes and which
 * controls show.
 */
export function useTaskPage(taskId: string, projectId: string): TaskPageState {
  const projectPath = useProjectPath();
  const canWriteExecutions = useHasProjectPermission("executions:write");
  const state = useTask(taskId, projectId);
  const task = state.status === "ready" ? state.task : null;
  const conversation = useConversation(task?.conversationId ?? null, {
    onChanged: state.reload,
    taskId,
  });
  const read = task?.conversationId ? conversation.conversation : null;
  const runsByTask = useConversationTaskRuns(read, taskId);
  const pageRuns = state.status === "ready" ? state.runs : null;
  const threadRuns = useMemo(
    () =>
      conversationThreadRuns({
        tasks: read?.tasks ?? [],
        pageTaskId: taskId,
        pageRuns: pageRuns ?? [],
        runsByTask,
      }),
    [read, taskId, pageRuns, runsByTask],
  );

  if (state.status === "loading" || state.status === "not-found") {
    return { status: state.status };
  }
  if (state.status === "error") {
    return { status: "error", message: state.message };
  }
  const stepHref = state.task.pipelineRunId
    ? taskRunPath(projectPath, state.task)
    : null;
  const controls = taskControlsFor({
    task: state.task,
    conversation: read,
    canWriteExecutions,
  });
  return {
    status: "ready",
    task: state.task,
    runs: state.runs,
    reload: state.reload,
    conversation,
    stepHref,
    reply: replyTargetFor(state.task, read),
    controls,
    latestRuns:
      controls.latestTaskId === taskId
        ? state.runs
        : (runsByTask.get(controls.latestTaskId) ?? []),
    threadRuns,
  };
}
