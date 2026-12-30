/**
 * What happens when a Task ends (succeeded, failed after its retries, or
 * cancelled), in or out of a pipeline: its conversation settles and its runs'
 * saved sessions are released (columns cleared, bytes taken off the meter)
 * and collected for deletion once the transaction commits, except its
 * conversation's newest, which a follow-up restores (decision 24 of
 * `docs/plans/conversations-never-end.md`).
 * A Task with no result schema whose run succeeded ends its conversation
 * with the run's `{ conversationId, summary }` first. Nothing is posted on
 * the work item: a step that wants a summary comment asks its agent to
 * write one. A failed chat (a Task with no work item) keeps its conversation
 * open.
 */
import { z } from "zod";
import type { AnyJsonValue } from "@scarn/core/common/contracts/json";
import {
  createUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { ConversationRepo } from "@scarn/core/conversations/conversation/application/conversation-repo";
import { ConversationEntity } from "@scarn/core/conversations/conversation/domain/conversation-entity";
import { ConversationMessageEntity } from "@scarn/core/conversations/conversation/domain/conversation-message-entity";
import type { TaskRunRepo } from "@scarn/core/tasks/task-run/application/task-run-repo";
import type { EndedTaskSessions } from "@scarn/core/tasks/task-run/application/delete-task-sessions";
import {
  releaseSupersededSessions,
  releaseTaskRunSessions,
  sessionScope,
  type TaskRunSessionsDeps,
} from "@scarn/core/tasks/task-run/application/task-run-sessions";
import type { TaskRunEntity } from "@scarn/core/tasks/task-run/domain/task-run-entity";
import type { GrantRequestRepo } from "@scarn/core/tasks/grant-request/application/grant-request-repo";
import {
  withdrawGrantRequest,
  type GrantRequest,
} from "@scarn/core/tasks/grant-request/domain/grant-request";
import type { TaskEntity } from "../domain/task-entity";
import type { TaskStatus } from "../contracts/task-status";
import type { WorkNotifier } from "@scarn/core/tasks/task-run/application/work-notifier";
import { startConversationWaitingTurn } from "./follow-up";
import type { TaskGroup } from "./task-group";
import type { TaskPipelineRunPort } from "./task-pipeline-run-port";
import type { TaskRepo } from "./task-repo";

export type OnTaskEndedDeps = Omit<TaskRunSessionsDeps, "taskRunRepo"> & {
  taskRepo: TaskRepo;
  grantRequestRepo: Pick<GrantRequestRepo, "findPendingByTaskId" | "save">;
  taskRunRepo: Pick<
    TaskRunRepo,
    "listOutlinesByTaskId" | "clearSessions" | "listSavedSessions" | "create"
  >;
  /** Told when the conversation's waiting follow-up starts its turn. */
  workNotifier: WorkNotifier;
  conversationRepo: ConversationRepo;
  timeProvider: TimeProvider;
  /** Lets the next waiting Task of the ended Task's concurrency group in. */
  taskGroup: Pick<TaskGroup, "ended">;
  /** Passes a keyed conversation's turn to the oldest step visit held for it. */
  taskPipelineRun: Pick<TaskPipelineRunPort, "passConversationTurn">;
  /** Collects the ended Tasks' sessions; the transaction's owner deletes them after commit. */
  endedTaskSessions?: EndedTaskSessions | undefined;
};

const ENDED_TASK_STATUSES: ReadonlySet<TaskStatus> = new Set([
  "succeeded",
  "failed",
  "cancelled",
]);

export const isTaskEnded = (task: TaskEntity): boolean =>
  ENDED_TASK_STATUSES.has(task.status);

const summaryResultSchema = z.object({ summary: z.string() });
const conversationResultSchema = z.object({
  conversationId: z.string(),
  summary: z.string(),
});

/** Whether `run` belongs to a Task that ends as a conversation: an agent Task with no result schema. */
export const endsAsConversation = (run: TaskRunEntity): boolean =>
  run.kind === "agent" && run.resultSchemaJson === null;

/**
 * The result a succeeded run of a Task with no result schema stores:
 * `{ conversationId, summary }`, the Task's conversation (a new id when it
 * has none yet) and the trimmed summary the agent reported.
 */
export const conversationResult = (
  task: TaskEntity,
  reported: AnyJsonValue,
): { conversationId: UuidV7; summary: string } => {
  const parsed = summaryResultSchema.safeParse(reported);
  return {
    conversationId: task.conversationId ?? createUuidV7(),
    summary: parsed.success ? parsed.data.summary.trim() : "",
  };
};

/**
 * Posts the summary of a Task with no result schema whose `run` succeeded as
 * the agent's closing message (when it isn't empty), linked to the grant
 * request `grantRequestId` the run ended with, if any, creating the
 * conversation the run's result names when the agent never handed over.
 */
const writeClosingMessage = async (
  task: TaskEntity,
  run: TaskRunEntity,
  grantRequestId: UuidV7 | null,
  deps: OnTaskEndedDeps,
  tx: DbExecutor,
): Promise<TaskEntity> => {
  const parsed = conversationResultSchema.safeParse(run.resultJson);
  if (!parsed.success) {
    return task;
  }
  const now = deps.timeProvider.now();
  const conversationId = parseUuidV7(parsed.data.conversationId);
  let ended = task;
  if (task.conversationId === null) {
    await deps.conversationRepo.create(
      ConversationEntity.start({
        id: conversationId,
        projectId: task.projectId,
        workItemId: task.workItemId,
        now,
      }),
      tx,
    );
    ended = await deps.taskRepo.save(
      task.withConversation(conversationId, now),
      tx,
    );
  }
  if (!parsed.data.summary) {
    return ended;
  }
  await deps.conversationRepo.insertMessage(
    ConversationMessageEntity.agent({
      conversationId,
      taskRunId: run.id,
      grantRequestId,
      body: parsed.data.summary,
      createdAt: now,
    }),
    tx,
  );
  return ended;
};

/** `task` holding no work item changes, saved, when it failed or was cancelled. */
const dropHeldWorkItemChanges = async (
  task: TaskEntity,
  deps: OnTaskEndedDeps,
  tx: DbExecutor,
): Promise<TaskEntity> =>
  task.status === "succeeded" || task.heldWorkItemChanges.length === 0
    ? task
    : await deps.taskRepo.save(
        task.clearHeldWorkItemChanges(deps.timeProvider.now()),
        tx,
      );

/**
 * Closes the ended Task's `pending` grant request, if any, as `withdrawn`.
 * A chat whose turn ended with a request (`run` succeeded asking for it)
 * keeps it pending for a person to decide (decision 11 of
 * `docs/plans/github-app-repo-access.md`); it is returned.
 */
const withdrawPendingRequest = async (
  task: TaskEntity,
  run: TaskRunEntity | null,
  deps: OnTaskEndedDeps,
  tx: DbExecutor,
): Promise<GrantRequest | null> => {
  const pending = await deps.grantRequestRepo.findPendingByTaskId(task.id, tx);
  if (!pending) {
    return null;
  }
  if (
    task.chatConfig !== null &&
    task.status === "succeeded" &&
    run?.status === "succeeded" &&
    pending.taskRunId === run.id
  ) {
    return pending;
  }
  await deps.grantRequestRepo.save(withdrawGrantRequest(pending), tx);
  return null;
};

/**
 * `task` just ended because `run` ended (or a person ended it, or it was
 * cancelled): starts its conversation's follow-up waiting for the turn
 * (rule 4), if any, leaves its conversation `idle` unless a next turn waits,
 * releases its runs' sessions (all of them without a conversation, else
 * all but the conversation's newest) and frees its place in
 * its concurrency group (`TaskGroup.ended`). A keyed conversation's turn
 * then passes to the oldest step visit held for it. A Task that failed or was
 * cancelled drops the work item changes it held from hand-overs, and a
 * grant request still pending is withdrawn, except the one a chat's turn
 * ended with (`withdrawPendingRequest`). Returns the Task as saved.
 */
export const onTaskEnded = async (
  endedTask: TaskEntity,
  run: TaskRunEntity | null,
  deps: OnTaskEndedDeps,
  tx: DbExecutor,
): Promise<TaskEntity> => {
  const task = await dropHeldWorkItemChanges(endedTask, deps, tx);
  const kept = await withdrawPendingRequest(task, run, deps, tx);
  const ended =
    run &&
    task.status === "succeeded" &&
    run.status === "succeeded" &&
    endsAsConversation(run)
      ? await writeClosingMessage(task, run, kept?.id ?? null, deps, tx)
      : task;
  let keyedConversationId: UuidV7 | null = null;
  if (ended.conversationId !== null) {
    await startConversationWaitingTurn(ended.conversationId, deps, tx);
    const conversation = await deps.conversationRepo.lock(
      ended.conversationId,
      tx,
    );
    if (conversation) {
      await deps.conversationRepo.save(
        conversation.settle(deps.timeProvider.now()),
        tx,
      );
      keyedConversationId = conversation.key === null ? null : conversation.id;
    }
    await releaseSupersededSessions(sessionScope(ended), deps, tx, {
      endedTaskId: ended.id,
    });
  } else {
    await releaseTaskRunSessions(
      await deps.taskRunRepo.listOutlinesByTaskId(ended.id, tx),
      deps,
      tx,
    );
  }
  await deps.taskGroup.ended(ended, tx);
  if (keyedConversationId !== null) {
    await deps.taskPipelineRun.passConversationTurn(
      keyedConversationId,
      tx,
      deps.endedTaskSessions,
    );
  }
  return ended;
};
