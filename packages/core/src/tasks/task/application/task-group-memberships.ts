import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TaskGroupDeps } from "./task-group";
import type { TaskMembership } from "./task-repo";

/** Rehydrates immutable memberships when a follow-up joins its predecessor's groups. */
export const membershipsOfTask = async (
  taskId: UuidV7,
  deps: Pick<TaskGroupDeps, "taskRepo" | "concurrencyGroupRepo">,
  tx: DbExecutor,
): Promise<TaskMembership[]> => {
  const keys = await deps.taskRepo.listMemberships(taskId, tx);
  const rows = await deps.concurrencyGroupRepo.loadMany(
    keys.map((key) => key.groupId),
    tx,
  );
  return keys.flatMap((key) => {
    const group = rows.find((row) => row.id === key.groupId);
    return group ? [{ group, scope: key.scope }] : [];
  });
};
