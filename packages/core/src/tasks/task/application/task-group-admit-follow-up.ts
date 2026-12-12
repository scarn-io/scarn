import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TaskEntity } from "../domain/task-entity";
import { followUpRunBase, holdsFloor } from "./follow-up";
import type { TaskGroupDeps } from "./task-group";

/** A promoted follow-up takes the floor only after its conversation's current Task ends. */
export const admitGroupedFollowUp = async (
  task: TaskEntity,
  now: Date,
  deps: TaskGroupDeps,
  tx: DbExecutor,
): Promise<void> => {
  const live =
    task.conversationId === null
      ? []
      : await deps.taskRepo.listLiveByConversationId(task.conversationId, tx);
  const turnRunning = live.some(
    (each) => each.id !== task.id && holdsFloor(each),
  );
  const base =
    task.previousTaskId === null || turnRunning
      ? {}
      : await followUpRunBase(task.previousTaskId, deps, tx);
  const admitted = task.admit({ blocked: false, turnRunning, ...base, now });
  await deps.taskRepo.save(admitted.task, tx);
  if (admitted.run) {
    const run = await deps.taskRunRepo.create(admitted.run, tx);
    deps.workNotifier.enqueued(run.projectId);
  }
};
