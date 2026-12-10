/**
 * Rule 5 of `docs/plans/conversations-never-end.md` (decision 15.5): a Task
 * can't finish while a turn is waiting for it. When the agent of a `turns`
 * Task finishes (the finish marker, or findings) while a person's message
 * waits for its next turn, the Task takes that turn instead of ending: the
 * run is recorded `yielded`, its findings are thrown away, and attempt 1 of
 * the next turn is queued. The agent sees the message and can finish again.
 */
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { agentMessageBody } from "@scarn/core/conversations/conversation/domain/agent-message-body";
import { ConversationMessageEntity } from "@scarn/core/conversations/conversation/domain/conversation-message-entity";
import type { ConversationRepo } from "@scarn/core/conversations/conversation/application/conversation-repo";
import type { ManagedLaunchRepo } from "@scarn/core/connections/managed-mcp-connection/application/managed-launch-repo";
import type { TaskRunEntity } from "@scarn/core/tasks/task-run/domain/task-run-entity";
import type { TaskEntity } from "../domain/task-entity";
import { continuesAfter } from "../domain/task-follow-up";
import { syncTaskWithRun, type SyncTaskWithRunDeps } from "./on-run-ended";
import { queueNextTurn, type QueueNextTurnDeps } from "./resume-task";
import type { TaskRepo } from "./task-repo";

/**
 * Whether `run`, finishing its locked `task`, must take the waiting turn
 * instead: `task` is in `turns` mode with a turn after `run`'s, its
 * conversation has no other live Task (a follow-up that took the messages),
 * and a person wrote while `run` ran (an undelivered message newer than it).
 */
export const finishWaitsForTurn = async (
  run: Pick<TaskRunEntity, "id" | "turn">,
  task: TaskEntity,
  deps: {
    taskRepo: Pick<TaskRepo, "listLiveByConversationId">;
    conversationRepo: Pick<ConversationRepo, "listUndeliveredInbound">;
  },
  tx: DbExecutor,
): Promise<boolean> => {
  if (task.conversationId === null || !continuesAfter(task, run.turn)) {
    return false;
  }
  const pending = await deps.conversationRepo.listUndeliveredInbound(
    task.conversationId,
    tx,
  );
  if (
    !pending.some(
      (message) => message.authorKind === "person" && message.id > run.id,
    )
  ) {
    return false;
  }
  const live = await deps.taskRepo.listLiveByConversationId(
    task.conversationId,
    tx,
  );
  return live.every((each) => each.id === task.id);
};

export type TakeWaitingTurnDeps = SyncTaskWithRunDeps &
  Omit<QueueNextTurnDeps, "grantRequestRepo" | "taskOutcomePort"> & {
    conversationRepo: Pick<ConversationRepo, "insertMessage">;
    managedLaunchRepo: Pick<ManagedLaunchRepo, "closeAllForRun">;
  };

/**
 * `run` (saved `yielded`) finished its Task while a turn waited
 * (`finishWaitsForTurn`): closes its managed launch connections, posts
 * `message`, the agent's closing words, when it isn't empty, and queues the
 * Task's next turn. The Task goes from `running` to `queued` with no stop
 * in between, so `taskOutcomePort` hears nothing: a pipeline visit stays
 * active. Returns the Task as saved.
 */
export const takeWaitingTurn = async (
  run: TaskRunEntity,
  message: string,
  deps: TakeWaitingTurnDeps,
  tx: DbExecutor,
  lockedTask?: TaskEntity,
): Promise<TaskEntity> => {
  const now = deps.timeProvider.now();
  await deps.managedLaunchRepo.closeAllForRun(run.id, now, tx);
  const { after } = await syncTaskWithRun(run, deps, tx, lockedTask);
  const { body } = agentMessageBody(message);
  if (body !== "" && after.conversationId !== null) {
    await deps.conversationRepo.insertMessage(
      ConversationMessageEntity.agent({
        conversationId: after.conversationId,
        taskRunId: run.id,
        body,
        createdAt: now,
      }),
      tx,
    );
  }
  return (await queueNextTurn(after, deps, tx)).task;
};
