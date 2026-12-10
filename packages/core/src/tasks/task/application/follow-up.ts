/**
 * Follow-up Tasks (decision 16 of `docs/plans/conversations-never-end.md`):
 * where a follow-up's first run starts, and starting the follow-up that
 * waited for its conversation's running turn (rule 4).
 */
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { TaskRunRepo } from "@scarn/core/tasks/task-run/application/task-run-repo";
import type { WorkNotifier } from "@scarn/core/tasks/task-run/application/work-notifier";
import { latestBaseCommit, reportedHead } from "../domain/base-commit";
import { latestEnvironmentVersion } from "../domain/environment-version";
import type { TaskEntity } from "../domain/task-entity";
import { startWaitingTurn } from "../domain/task-follow-up";
import type { NewTaskRunProps } from "../domain/task-instructions";
import { compareRunPlace } from "../domain/task-run-place";
import type { TaskRepo } from "./task-repo";

export type FollowUpRunBase = Pick<
  NewTaskRunProps,
  "baseBranch" | "baseCommit" | "environmentVersionId"
>;

/**
 * Where a follow-up of `followedTaskId` starts: the followed Task's last
 * work branch (else its first base branch), with its pinned commit and
 * environment version, as its own next turn would. When that last work
 * branch came from a chat run that reported the commit it pushed, the
 * follow-up pins to that commit instead (`reportedHead`).
 */
export const followUpRunBase = async (
  followedTaskId: UuidV7,
  deps: { taskRunRepo: Pick<TaskRunRepo, "listOutlinesByTaskId"> },
  tx: DbExecutor,
): Promise<FollowUpRunBase> => {
  const runs = [
    ...(await deps.taskRunRepo.listOutlinesByTaskId(followedTaskId, tx)),
  ].sort(compareRunPlace);
  const lastWithBranch = runs.filter((run) => run.workBranch !== null).at(-1);
  return {
    ...(reportedHead(lastWithBranch) ?? {
      baseBranch: lastWithBranch?.workBranch ?? runs[0]?.baseBranch ?? null,
      baseCommit: latestBaseCommit(runs),
    }),
    environmentVersionId: latestEnvironmentVersion(runs),
  };
};

export type StartWaitingTurnDeps = {
  taskRepo: Pick<TaskRepo, "listLiveByConversationId" | "lock" | "save">;
  taskRunRepo: Pick<TaskRunRepo, "listOutlinesByTaskId" | "create">;
  timeProvider: TimeProvider;
  workNotifier: WorkNotifier;
};

/**
 * Rule 4: the conversation's turn ended, so its follow-up waiting for it
 * (`waiting_for_turn`) starts with turn 1. Nothing happens while another
 * Task of the conversation still has the floor. Locks the follow-up, which
 * is newer than any Task the caller holds.
 */
export const startConversationWaitingTurn = async (
  conversationId: UuidV7,
  deps: StartWaitingTurnDeps,
  tx: DbExecutor,
): Promise<TaskEntity | null> => {
  const live = await deps.taskRepo.listLiveByConversationId(conversationId, tx);
  const waiting = live.find((task) => task.status === "waiting_for_turn");
  if (!waiting || live.some((task) => holdsFloor(task))) {
    return null;
  }
  const locked = await deps.taskRepo.lock(waiting.id, tx);
  if (locked?.status !== "waiting_for_turn" || locked.previousTaskId === null) {
    return null;
  }
  const started = startWaitingTurn(locked, {
    ...(await followUpRunBase(locked.previousTaskId, deps, tx)),
    now: deps.timeProvider.now(),
  });
  const task = await deps.taskRepo.save(started.task, tx);
  const run = await deps.taskRunRepo.create(started.run, tx);
  deps.workNotifier.enqueued(run.projectId);
  return task;
};

/** Whether `task` has its conversation's floor: live and not waiting to start. */
export const holdsFloor = (task: TaskEntity): boolean =>
  task.status !== "waiting_for_turn" &&
  task.status !== "waiting_for_concurrency_slot" &&
  task.status !== "succeeded" &&
  task.status !== "failed" &&
  task.status !== "cancelled";
