/**
 * A person presses Finish on a paused `turns` Task with no result schema
 * (decision 23 of `docs/plans/conversations-never-end.md`): it ends as when
 * its agent calls `scarn-finish-task`.
 */
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  InvariantViolationError,
  ResourceNotFoundError,
} from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import { postConversationSystemMessage } from "@scarn/core/conversations/conversation/application/conversation-messages";
import type { TaskRunRepo } from "@scarn/core/tasks/task-run/application/task-run-repo";
import {
  getTaskInputSchema,
  type GetTaskInput,
} from "../contracts/task-contracts";
import type { TaskEntity } from "../domain/task-entity";
import { TaskNotFinishableError } from "../domain/task-turns";
import { onTaskEnded } from "./on-task-ended";
import {
  actorName,
  latestRun,
  runsOf,
  type ActedOnTask,
  type ActOnTaskDeps,
} from "./resume-task";

export type FinishTaskDeps = ActOnTaskDeps & {
  taskRunRepo: Pick<TaskRunRepo, "lockByConversationId">;
};

/**
 * Locks `task`'s conversation the way `sendMessage` does (its runs, its
 * newest Task, the conversation) and `task` itself. Returns `task` locked.
 */
const lockConversationOf = async (
  task: TaskEntity,
  deps: FinishTaskDeps,
  tx: DbExecutor,
): Promise<TaskEntity> => {
  if (task.conversationId !== null) {
    await deps.taskRunRepo.lockByConversationId(task.conversationId, tx);
    await deps.taskRepo.lockByConversationId(task.conversationId, tx);
    await deps.conversationRepo.lock(task.conversationId, tx);
  }
  const locked = await deps.taskRepo.lock(task.id, tx);
  if (!locked) {
    throw new InvariantViolationError(
      `Task ${task.id} disappeared while finishing it`,
      "TASK_MISSING",
    );
  }
  return locked;
};

/**
 * Whether a turn waits in `task`'s conversation: a person's message not yet
 * delivered and sent after `latest`, its latest run, started (an earlier one
 * was that run's to read), or another Task (a follow-up) not ended.
 */
const turnWaits = async (
  task: TaskEntity,
  latest: { id: string } | null,
  deps: FinishTaskDeps,
  tx: DbExecutor,
): Promise<boolean> => {
  if (task.conversationId === null) {
    return false;
  }
  const live = await deps.taskRepo.listLiveByConversationId(
    task.conversationId,
    tx,
  );
  if (live.some((each) => each.id !== task.id)) {
    return true;
  }
  return (
    await deps.conversationRepo.listUndeliveredInbound(task.conversationId, tx)
  ).some(
    (message) =>
      message.authorKind === "person" &&
      (latest === null || message.id > latest.id),
  );
};

/**
 * Finish (`POST /tasks/:taskId/finish`): the paused `turns` Task with no
 * result schema succeeds with `{ conversationId, summary }`, the summary
 * being the agent's last message, after a `system` message naming who
 * finished it; its places are freed (`onTaskEnded`) and `taskOutcomePort`
 * hears of it, so a pipeline visit goes on. Needs `executions:write`.
 * Refused with 422 `TASK_NOT_FINISHABLE` (`meta.reason`) on a default-mode
 * Task, one with a result schema, one not waiting for a person, or while a
 * turn waits. Runs in `tx`.
 */
export const finishTask = async (
  input: { taskId: GetTaskInput },
  deps: FinishTaskDeps,
  tx: DbExecutor,
): Promise<Result<ActedOnTask, ResourceNotFoundError>> => {
  const taskId = getTaskInputSchema.parse(input.taskId);
  const found = await deps.taskRepo.load(taskId, tx);
  if (!found) {
    return Result.err(new ResourceNotFoundError("Task", taskId));
  }
  await deps.userAuthz.requireProjectPermission({
    projectId: found.projectId,
    permission: "executions:write",
    dbExecutor: tx,
  });
  const task = await lockConversationOf(found, deps, tx);
  const now = deps.timeProvider.now();
  const summary =
    task.conversationId === null
      ? ""
      : ((
          await deps.conversationRepo.findLastAgentMessage(
            task.conversationId,
            tx,
          )
        )?.body ?? "");
  const finished = task.finish(summary, now);
  const latest = latestRun(task, await runsOf(task, deps, tx));
  if (await turnWaits(task, latest, deps, tx)) {
    throw new TaskNotFinishableError(task, "turn_waiting");
  }
  const conversation =
    task.conversationId === null
      ? null
      : await deps.conversationRepo.lock(task.conversationId, tx);
  if (!conversation) {
    throw new InvariantViolationError(
      `Task ${task.id} waits for a person with no conversation`,
      "TASK_CONVERSATION_MISSING",
    );
  }
  await postConversationSystemMessage(
    conversation,
    `${await actorName(deps, tx)} finished the Task`,
    (current) => current,
    { ...deps, actorId: deps.userAuthz.actorId },
    tx,
  );
  const saved = await onTaskEnded(
    await deps.taskRepo.save(finished, tx),
    null,
    deps,
    tx,
  );
  await deps.taskOutcomePort.taskChanged(saved, latest, tx);
  return Result.ok({ conversationId: conversation.id });
};
