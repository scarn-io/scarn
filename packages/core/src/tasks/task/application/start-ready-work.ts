import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { TaskRunRepo } from "@scarn/core/tasks/task-run/application/task-run-repo";
import type { WorkNotifier } from "@scarn/core/tasks/task-run/application/work-notifier";
import type { WorkItemBlockRepo } from "@scarn/core/work-items/work-item-block/application/work-item-block-repo";
import type { TaskEntity } from "../domain/task-entity";
import type { TaskRepo } from "./task-repo";

export type StartReadyWorkDeps = {
  taskRepo: TaskRepo;
  taskRunRepo: TaskRunRepo;
  workItemBlockRepo: WorkItemBlockRepo;
  timeProvider: TimeProvider;
  workNotifier: WorkNotifier;
};

/**
 * A Task waits for its work item only before its first run, so a ready one
 * starts attempt 1 of turn 1.
 */
const startFirstRun = async (
  task: TaskEntity,
  deps: StartReadyWorkDeps,
  tx: DbExecutor,
): Promise<void> => {
  const runs = await deps.taskRunRepo.listByTaskId(task.id, tx);
  task.assertWaitingForFirstRun(runs.length);
  const now = deps.timeProvider.now();
  const run = await deps.taskRunRepo.create(
    task.startRun({ status: "queued", now }),
    tx,
  );
  deps.workNotifier.enqueued(run.projectId);
  await deps.taskRepo.save(task.followRun(run, now), tx);
};

/**
 * Given work items whose readiness may have changed, queues the next run of
 * every `waiting_for_work` Task on each one that is now ready (no open
 * blockers). Runs in the transaction of the change that caused it, behind
 * `WorkItemEventsPort`.
 */
export const startReadyWork = async (
  workItemIds: UuidV7[],
  deps: StartReadyWorkDeps,
  tx: DbExecutor,
): Promise<void> => {
  const uniqueIds = [...new Set(workItemIds)];
  if (uniqueIds.length === 0) {
    return;
  }

  const waiting = await deps.taskRepo.lockWaitingForWorkByWorkItemIds(
    uniqueIds,
    tx,
  );
  if (waiting.length === 0) {
    return;
  }

  const blocked = new Set(
    await deps.workItemBlockRepo.listIdsWithOpenBlockers(
      [
        ...new Set(
          waiting.flatMap((task) =>
            task.workItemId === null ? [] : [task.workItemId],
          ),
        ),
      ],
      tx,
    ),
  );
  for (const task of waiting) {
    if (task.workItemId !== null && !blocked.has(task.workItemId)) {
      await startFirstRun(task, deps, tx);
    }
  }
};
