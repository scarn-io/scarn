import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { TaskConcurrencyGroupContract } from "../contracts/task-concurrency-group-contracts";
import type { TaskRepo } from "./task-repo";

/**
 * `GET /projects/:projectId/tasks/:taskId/concurrency-groups`: the group
 * instances the Task is in, by group ID, each with its
 * stored limit, how many of its Tasks hold and wait for a place, whether
 * it's full and which Tasks hold it. A Task in another project is not
 * found. Requires `executions:read`. Takes no locks.
 */
export const listTaskConcurrencyGroups = async (
  input: { projectId: UuidV7; taskId: UuidV7 },
  {
    userAuthz,
    taskRepo,
    dbExecutor,
  }: {
    userAuthz: UserAuthorizationService;
    taskRepo: Pick<
      TaskRepo,
      "loadProjectId" | "listMemberships" | "listLiveInConcurrencyGroup"
    >;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<Result<TaskConcurrencyGroupContract[], ResourceNotFoundError>> => {
  const db = dbExecutor ?? getDb();
  const projectId = await taskRepo.loadProjectId(input.taskId, db);
  if (projectId !== input.projectId) {
    return Result.err(new ResourceNotFoundError("Task", input.taskId));
  }
  await userAuthz.requireProjectPermission({
    projectId,
    permission: "executions:read",
  });
  const memberships = await taskRepo.listMemberships(input.taskId, db);
  const groups: TaskConcurrencyGroupContract[] = [];
  for (const group of memberships) {
    const live = await taskRepo.listLiveInConcurrencyGroup(group, db);
    const holding = live.filter(
      (task) => task.status !== "waiting_for_concurrency_slot",
    );
    groups.push({
      groupId: group.groupId,
      kind: group.kind,
      name: group.name,
      per: group.per,
      scope: group.scope === "" ? null : group.scope,
      max: group.max,
      waiting: group.waiting,
      liveTasks: holding.length,
      waitingTasks: live.length - holding.length,
      full: group.max !== null && holding.length >= group.max,
      heldBy: holding.map((task) => ({
        id: task.id,
        name: task.name,
        status: task.status,
      })),
    });
  }
  return Result.ok(groups);
};
