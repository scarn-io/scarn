import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { getDb } from "@scarn/core/lib/db";
import { InvariantViolationError } from "@scarn/core/lib/errors";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { ManagedLaunchRepo } from "@scarn/core/connections/managed-mcp-connection/application/managed-launch-repo";
import type { TaskRunRepo } from "@scarn/core/tasks/task-run/application/task-run-repo";
import type { TaskRunEntity } from "@scarn/core/tasks/task-run/domain/task-run-entity";
import type { WorkNotifier } from "@scarn/core/tasks/task-run/application/work-notifier";
import {
  notifyRepoConversation,
  type NotifyRepoConversationDeps,
} from "@scarn/core/notifications/user-notification/application/notify-repo-conversation";
import { FAILED_RUN_STATUSES, retryDecision } from "../domain/retry-decision";
import { namedRunError } from "../domain/run-error";
import { retryBase } from "../domain/base-commit";
import { latestEnvironmentVersion } from "../domain/environment-version";
import { isLaterRun } from "../domain/task-run-place";
import type { TaskEntity } from "../domain/task-entity";
import {
  handOver,
  type AgentGrantRequest,
  type HandOverDeps,
} from "./hand-over";
import {
  isTaskEnded,
  onTaskEnded,
  type OnTaskEndedDeps,
} from "./on-task-ended";
import { resume } from "./resume-task";
import type { SlackThreadReplyPort } from "./slack-thread-reply-port";
import type { TaskOutcomePort } from "./task-outcome-port";
import type { TaskRepo } from "./task-repo";

export type SyncTaskWithRunDeps = {
  taskRepo: TaskRepo;
  taskRunRepo: Pick<TaskRunRepo, "hasLaterRun">;
  timeProvider: TimeProvider;
};

export type OnRunEndedDeps = SyncTaskWithRunDeps &
  OnTaskEndedDeps & {
    taskRunRepo: Pick<
      TaskRunRepo,
      "hasLaterRun" | "listOutlinesByTaskId" | "create"
    >;
    taskOutcomePort: TaskOutcomePort;
    /** Posts the answer, or a failure with no retry left, to the conversation's Slack thread. */
    slackThreadReply: Pick<SlackThreadReplyPort, "answered" | "failed">;
    workNotifier: WorkNotifier;
    notifications: NotifyRepoConversationDeps;
    managedLaunchRepo: Pick<
      ManagedLaunchRepo,
      "closeAllForRun" | "listOperations"
    >;
  };

const loadTask = async (
  run: TaskRunEntity,
  taskRepo: TaskRepo,
  tx?: DbExecutor,
): Promise<TaskEntity> => {
  const task = tx
    ? await taskRepo.lock(run.taskId, tx)
    : await taskRepo.load(run.taskId);
  if (!task) {
    throw new InvariantViolationError(
      `Task ${run.taskId} of run ${run.id} is missing`,
      "TASK_MISSING",
    );
  }
  return task;
};

/**
 * Brings `run`'s Task in step with `run` (see `TaskEntity.followRun`) and
 * saves it when that changed it. Returns the Task before and after.
 * `lockedTask` is the Task as the caller already locked it in `tx`; without
 * it the Task is locked here.
 */
export const syncTaskWithRun = async (
  run: TaskRunEntity,
  deps: SyncTaskWithRunDeps,
  tx?: DbExecutor,
  lockedTask?: TaskEntity,
): Promise<{ before: TaskEntity; after: TaskEntity }> => {
  if (!tx) {
    return await getDb().transaction((lockedTx) =>
      syncTaskWithRun(run, deps, lockedTx),
    );
  }
  const task = lockedTask ?? (await loadTask(run, deps.taskRepo, tx));
  if (await deps.taskRunRepo.hasLaterRun(run, tx)) {
    return { before: task, after: task };
  }
  return await followLatestRun(run, task, deps, tx);
};

/**
 * `syncTaskWithRun` for a `run` the caller already knows is its locked
 * `task`'s latest.
 */
const followLatestRun = async (
  run: TaskRunEntity,
  task: TaskEntity,
  deps: SyncTaskWithRunDeps,
  tx: DbExecutor,
): Promise<{ before: TaskEntity; after: TaskEntity }> => {
  const followed = task.followRun(run, deps.timeProvider.now());
  return {
    before: task,
    after: followed === task ? task : await deps.taskRepo.save(followed, tx),
  };
};

/**
 * Whether `run` timed out or was abandoned while a relayed managed call was
 * still leased, so that call's outcome is unknown. A run that failed by
 * itself reported its own end, so only these two statuses are checked.
 */
const hasUnknownOperation = async (
  run: TaskRunEntity,
  deps: OnRunEndedDeps,
  tx: DbExecutor,
): Promise<boolean> =>
  (run.status === "timeout" || run.status === "abandoned") &&
  (await deps.managedLaunchRepo.listOperations(run.id, tx)).length > 0;

/**
 * The `retry` run the Task's retry policy gives a failed `run`, created; null
 * when `run` didn't fail, isn't the Task's latest run, or isn't retried
 * (see `retryDecision`, which also never retries a run left with an
 * unknown managed operation). The budget counts only the attempts of `run`'s
 * turn. The retry starts from its turn's base branch
 * (`retryBase`) with the same input and a fresh session.
 */
const queueRetryRun = async (
  run: TaskRunEntity,
  task: TaskEntity,
  deps: OnRunEndedDeps,
  tx: DbExecutor,
): Promise<TaskRunEntity | null> => {
  if (!FAILED_RUN_STATUSES.has(run.status) || task.retryJson === null) {
    return null;
  }
  const runs = await deps.taskRunRepo.listOutlinesByTaskId(run.taskId, tx);
  if (runs.some((each) => isLaterRun(each, run))) {
    return null;
  }
  const failure = {
    ...namedRunError(run),
    operationUnknown: await hasUnknownOperation(run, deps, tx),
  };
  if (!retryDecision(task.retryJson, failure, run.attempt).retry) {
    return null;
  }
  const retry = await deps.taskRunRepo.create(
    task.retry(run, {
      status: "queued",
      ...retryBase(runs, run),
      environmentVersionId: latestEnvironmentVersion([...runs, run]),
      now: deps.timeProvider.now(),
    }),
    tx,
  );
  deps.workNotifier.enqueued(retry.projectId);
  return retry;
};

/**
 * Tells a chat's creator its Task ended: its answer is ready (a default-mode
 * hand-over ends a chat `succeeded`), or it failed for good (no retry is
 * left). A chat with no starting user (started by an integration) tells no
 * one.
 */
const notifyChatEnded = async (
  task: TaskEntity,
  deps: OnRunEndedDeps,
  tx: DbExecutor,
): Promise<void> => {
  if (
    task.chatConfig === null ||
    task.conversationId === null ||
    task.startedByUserId === null ||
    (task.status !== "failed" && task.status !== "succeeded")
  ) {
    return;
  }
  await notifyRepoConversation(
    {
      event: task.status === "failed" ? "failed" : "answer_ready",
      projectId: task.projectId,
      taskId: task.id,
      conversationId: task.conversationId,
      recipientUserId: task.startedByUserId,
      now: deps.timeProvider.now(),
    },
    deps.notifications,
    tx,
  );
};

/**
 * Rule 4 of `docs/plans/conversations-never-end.md`: a paused `turns` Task
 * whose person already wrote while its attempt ran takes those messages as
 * its next turn at once, so the conversation is `queued` for it again.
 * Messages from before the attempt (an older UUIDv7 than the run's) were its
 * own turn's, even if it never fetched them.
 */
const startWaitingNextTurn = async (
  task: TaskEntity,
  run: Pick<TaskRunEntity, "id">,
  deps: OnRunEndedDeps,
  tx: DbExecutor,
): Promise<TaskEntity> => {
  if (task.status !== "waiting_for_person" || task.conversationId === null) {
    return task;
  }
  const pending = await deps.conversationRepo.listUndeliveredInbound(
    task.conversationId,
    tx,
  );
  const sentDuringRun = pending.some(
    (message) => message.authorKind === "person" && message.id > run.id,
  );
  if (!sentDuringRun) {
    return task;
  }
  const conversation = await deps.conversationRepo.lock(
    task.conversationId,
    tx,
  );
  if (conversation) {
    await deps.conversationRepo.save(
      conversation.acceptPersonMessage(deps.timeProvider.now()),
      tx,
    );
  }
  return await resume(task, deps, tx);
};

/**
 * The final message of a run that yielded, the grant request it carried, and
 * what handing it over needs.
 */
export type RunHandOver = {
  message: string;
  grantRequest?: AgentGrantRequest | undefined;
  deps: HandOverDeps;
};

/**
 * Records how `run` ended on its Task. First it closes the run's open
 * managed launch connections, so their relay capabilities stop working in
 * the same transaction that ends the run. A failure the Task's retry policy
 * retries queues the next run and leaves the Task `queued`, unseen by
 * `taskOutcomePort`. A `hand_over` yield that left the Task waiting for a
 * person (it had turns left) posts `handOver.message` to the Task's
 * conversation first (`handOver`), and queues its next turn at once when a
 * person already wrote (rule 4). A Task that ended goes through
 * `onTaskEnded`; a chat that ended tells its creator, and a Task that
 * failed tells its conversation's Slack thread (`slackThreadReply`). Then
 * `taskOutcomePort` hears of the Task in `tx` when its status changed.
 * `lockedTask` is the Task as the caller already locked it in `tx`; without
 * it the Task is locked here. Returns the Task as saved.
 */
export const onRunEnded = async (
  run: TaskRunEntity,
  deps: OnRunEndedDeps,
  tx: DbExecutor,
  yielded?: RunHandOver,
  lockedTask?: TaskEntity,
): Promise<TaskEntity> => {
  await deps.managedLaunchRepo.closeAllForRun(
    run.id,
    deps.timeProvider.now(),
    tx,
  );
  const current = lockedTask ?? (await loadTask(run, deps.taskRepo, tx));
  if (await deps.taskRunRepo.hasLaterRun(run, tx)) {
    return current;
  }
  const retry = await queueRetryRun(run, current, deps, tx);
  if (retry !== null) {
    return (await followLatestRun(retry, current, deps, tx)).after;
  }
  const { before, after: synced } = await followLatestRun(
    run,
    current,
    deps,
    tx,
  );
  let after = synced;
  if (run.status === "yielded" && synced.status === "waiting_for_person") {
    if (!yielded) {
      throw new InvariantViolationError(
        `Run ${run.id} handed over without its final message`,
        "TASK_HAND_OVER_MESSAGE_MISSING",
      );
    }
    after = await handOver(
      synced,
      run,
      { message: yielded.message, grantRequest: yielded.grantRequest },
      yielded.deps,
      tx,
    );
    const resumed = await startWaitingNextTurn(after, run, deps, tx);
    if (resumed !== after) {
      await deps.taskOutcomePort.taskChanged(after, run, tx);
      return resumed;
    }
  }
  if (after.status !== before.status && isTaskEnded(after)) {
    after = await onTaskEnded(after, run, deps, tx);
    await notifyChatEnded(after, deps, tx);
    if (after.status === "failed") {
      await deps.slackThreadReply.failed(after, run.id, tx);
    }
  }
  if (after.status !== before.status) {
    await deps.taskOutcomePort.taskChanged(after, run, tx);
  }
  return after;
};
