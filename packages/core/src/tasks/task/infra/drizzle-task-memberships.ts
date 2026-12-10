import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  concurrencyGroups,
  taskConcurrencyGroups,
  tasks,
} from "@scarn/core/lib/db/schema";
import {
  concurrencyGroupLockKey,
  inLockOrder,
} from "../application/concurrency-group-lock-order";
import type {
  ConcurrencyGroupKey,
  TaskMembership,
} from "../application/task-repo";
import type { TaskEntity } from "../domain/task-entity";

/** Inserts a new Task's `task_concurrency_groups` rows. */
export const insertTaskMemberships = async (
  task: Pick<TaskEntity, "id" | "projectId">,
  memberships: readonly TaskMembership[],
  dbExecutor: DbExecutor,
): Promise<void> => {
  if (memberships.length === 0) {
    return;
  }
  await dbExecutor
    .insert(taskConcurrencyGroups)
    .values(
      memberships.map(({ group, scope }) => ({
        taskId: task.id,
        projectId: task.projectId,
        concurrencyGroupId: group.id,
        scope,
      })),
    )
    .onConflictDoNothing();
};

const membershipColumns = {
  groupId: concurrencyGroups.id,
  projectId: concurrencyGroups.projectId,
  kind: concurrencyGroups.kind,
  name: concurrencyGroups.name,
  per: concurrencyGroups.per,
  max: concurrencyGroups.max,
  waiting: concurrencyGroups.waiting,
  scope: taskConcurrencyGroups.scope,
};

type MembershipRow = {
  groupId: string;
  projectId: string;
  kind: ConcurrencyGroupKey["kind"];
  name: string;
  per: ConcurrencyGroupKey["per"];
  max: number | null;
  waiting: number | null;
  scope: string;
};

const toKey = (row: MembershipRow): ConcurrencyGroupKey => ({
  ...row,
  groupId: parseUuidV7(row.groupId),
  projectId: parseUuidV7(row.projectId),
});

/** The Task's group instances, with each group row as stored, by group ID. */
export const selectTaskMemberships = async (
  taskId: string,
  dbExecutor: DbExecutor,
): Promise<ConcurrencyGroupKey[]> => {
  const rows = await dbExecutor
    .select(membershipColumns)
    .from(taskConcurrencyGroups)
    .innerJoin(
      concurrencyGroups,
      eq(concurrencyGroups.id, taskConcurrencyGroups.concurrencyGroupId),
    )
    .where(eq(taskConcurrencyGroups.taskId, taskId))
    .orderBy(asc(concurrencyGroups.id));
  return rows.map(toKey);
};

const inAnyInstance = (groups: readonly ConcurrencyGroupKey[]) =>
  or(
    ...groups.map((group) =>
      and(
        eq(taskConcurrencyGroups.concurrencyGroupId, group.groupId),
        eq(taskConcurrencyGroups.scope, group.scope),
      ),
    ),
  );

const memberIdsOf = (
  groups: readonly ConcurrencyGroupKey[],
  dbExecutor: DbExecutor,
) =>
  dbExecutor
    .select({ id: taskConcurrencyGroups.taskId })
    .from(taskConcurrencyGroups)
    .where(inAnyInstance(groups));

/**
 * The `waiting_for_concurrency_slot` Tasks in any of the group instances,
 * each with every group instance it's in. Reads without locks.
 */
export const selectWaitingMemberships = async (
  groups: readonly ConcurrencyGroupKey[],
  dbExecutor: DbExecutor,
): Promise<Map<UuidV7, ConcurrencyGroupKey[]>> => {
  const byTask = new Map<UuidV7, ConcurrencyGroupKey[]>();
  if (groups.length === 0) {
    return byTask;
  }
  const rows = await dbExecutor
    .select({ taskId: taskConcurrencyGroups.taskId, ...membershipColumns })
    .from(taskConcurrencyGroups)
    .innerJoin(
      concurrencyGroups,
      eq(concurrencyGroups.id, taskConcurrencyGroups.concurrencyGroupId),
    )
    .innerJoin(tasks, eq(tasks.id, taskConcurrencyGroups.taskId))
    .where(
      and(
        eq(tasks.status, "waiting_for_concurrency_slot"),
        inArray(taskConcurrencyGroups.taskId, memberIdsOf(groups, dbExecutor)),
      ),
    )
    .orderBy(asc(taskConcurrencyGroups.taskId), asc(concurrencyGroups.id));
  for (const { taskId, ...row } of rows) {
    const id = parseUuidV7(taskId);
    byTask.set(id, [...(byTask.get(id) ?? []), toKey(row)]);
  }
  return byTask;
};

/** Selects the `waiting_for_concurrency_slot` Tasks in any of the group instances. */
export const waitingInConcurrencyGroups = (
  groups: readonly ConcurrencyGroupKey[],
  dbExecutor: DbExecutor,
) =>
  dbExecutor
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.status, "waiting_for_concurrency_slot"),
        inArray(tasks.id, memberIdsOf(groups, dbExecutor)),
      ),
    )
    .orderBy(asc(tasks.createdAt), asc(tasks.id))
    .for("update", { skipLocked: true });

const lockKeySql = (group: ConcurrencyGroupKey) =>
  sql`hashtextextended(${concurrencyGroupLockKey(group)}, 0)`;

/** Takes each instance's advisory lock, once each, in lock-key order. */
export const lockConcurrencyGroupsInOrder = async (
  groups: readonly ConcurrencyGroupKey[],
  dbExecutor: DbExecutor,
): Promise<void> => {
  for (const group of inLockOrder(groups)) {
    await dbExecutor.execute(
      sql`select pg_advisory_xact_lock(${lockKeySql(group)})`,
    );
  }
};

/** Takes the instance's advisory lock if no other transaction holds it. */
export const tryLockConcurrencyGroup = async (
  group: ConcurrencyGroupKey,
  dbExecutor: DbExecutor,
): Promise<boolean> => {
  const result = await dbExecutor.execute<{ locked: boolean }>(
    sql`select pg_try_advisory_xact_lock(${lockKeySql(group)}) as locked`,
  );
  return result.rows[0]?.locked === true;
};
