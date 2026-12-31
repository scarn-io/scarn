/**
 * Which controls a Task's page offers (decision 23 of
 * `docs/plans/conversations-never-end.md`). Reply is the composer, shown
 * whenever the Task has a conversation; the rest act on the conversation's
 * latest Task (the page's own when it has no conversation):
 * - Retry with steering: a pipeline visit's agent step, on the newest visit
 *   in the conversation; disabled until its pipeline run has settled (the
 *   server refuses a visit it can't rerun).
 * - Ask a question about this: a step's Task that isn't live.
 * - Cancel: while the latest Task is live (not a code Task, which can't stop).
 * - Finish: a paused `turns` Task with no result schema; disabled while a
 *   message waits for its next turn.
 * - Retry: after a failure or a Cancel, never on a pipeline-owned Task. A
 *   chat whose turn failed shows its Retry with the failure instead.
 *
 * A chat shows Reply, Cancel and Retry only.
 */
import type { ConversationContract } from "@scarn/api/frontend-contracts";
import { RUN_NOT_FINISHED_REASON } from "@/components/executions/execution-step-action-guards";
import {
  isPipelineRunOpen,
  isTaskLive,
  type TaskDetail,
  type TaskStatus,
} from "./task-api";

export type TaskControls = {
  /** The Task Cancel, Finish and Retry act on. */
  latestTaskId: string;
  latestStatus: TaskStatus;
  cancel: boolean;
  /** `null` when hidden. */
  finish: { disabled: boolean } | null;
  retry: boolean;
  /** The pipeline visit a steer reruns; `null` when hidden. */
  steer: {
    pipelineRunId: string;
    visitId: string;
    /** Why it is disabled for now; `null` when it can be used. */
    blockedReason: string | null;
  } | null;
  ask: boolean;
};

type ControlsTask = Pick<
  TaskDetail,
  | "id"
  | "kind"
  | "status"
  | "pipelineRunId"
  | "pipelineRunStatus"
  | "visitId"
  | "source"
>;

export function taskControlsFor({
  task,
  conversation,
  canWriteExecutions,
}: {
  task: ControlsTask;
  conversation: ConversationContract | null;
  canWriteExecutions: boolean;
}): TaskControls {
  const tasks = conversation?.tasks ?? [];
  const latest = tasks.at(-1) ?? null;
  const latestStatus = latest?.status ?? task.status;
  const latestOwnedByPipeline = latest
    ? latest.visitId !== null
    : task.pipelineRunId !== null;
  const isChat = Boolean(conversation?.state);
  const live = isTaskLive(latestStatus);
  const steerVisitId =
    [...tasks].reverse().find((entry) => entry.visitId !== null)?.visitId ??
    task.visitId;
  const isStepTask =
    task.pipelineRunId !== null || task.source.kind === "step_definition";

  if (!canWriteExecutions) {
    return {
      latestTaskId: latest?.id ?? task.id,
      latestStatus,
      cancel: false,
      finish: null,
      retry: false,
      steer: null,
      ask: false,
    };
  }
  return {
    latestTaskId: latest?.id ?? task.id,
    latestStatus,
    cancel: live && task.kind !== "code",
    finish:
      !isChat &&
      latest !== null &&
      latest.status === "waiting_for_person" &&
      latest.takesTurns &&
      !latest.hasResultSchema
        ? { disabled: conversation?.status === "queued" }
        : null,
    retry:
      (latestStatus === "failed" || latestStatus === "cancelled") &&
      !latestOwnedByPipeline &&
      conversation?.state !== "failed",
    steer:
      !isChat &&
      task.kind === "agent" &&
      task.pipelineRunId !== null &&
      steerVisitId !== null
        ? {
            pipelineRunId: task.pipelineRunId,
            visitId: steerVisitId,
            blockedReason: isPipelineRunOpen(task)
              ? RUN_NOT_FINISHED_REASON
              : null,
          }
        : null,
    ask:
      !isChat && isStepTask && !live && latestStatus !== "waiting_for_person",
  };
}
