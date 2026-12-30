import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  notInArray,
  sql,
} from "drizzle-orm";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  taskConcurrencyGroups,
  taskRuns,
  tasks,
} from "@scarn/core/lib/db/schema";
import {
  lockPrunableScheduled,
  selectPrunableScheduled,
} from "./scheduled-task-pruning-queries";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { PersistenceError } from "@scarn/core/lib/errors";
import { readRowsSkippingUnreadable } from "@scarn/core/lib/db/stored-json";
import { noopLogger, type Logger } from "@scarn/observability/logging";
import type { ConcurrencyGroupKey, TaskRepo } from "../application/task-repo";
import type { TaskEntity } from "../domain/task-entity";
import type { TaskStatus } from "../contracts/task-status";
import {
  insertTaskMemberships,
  lockConcurrencyGroupsInOrder,
  selectTaskMemberships,
  selectWaitingMemberships,
  tryLockConcurrencyGroup,
  waitingInConcurrencyGroups,
} from "./drizzle-task-memberships";
import { loadConversationTasks } from "./drizzle-conversation-tasks";
import { loadTaskRunFacts } from "./drizzle-task-run-facts";
import { effectiveTaskStatusSql } from "./task-effective-status-sql";
import {
  describeTaskRow,
  readTaskRow,
  taskRowToEntity,
  toRow,
  type TaskRow,
} from "./drizzle-task-row";

export {
  describeTaskRow,
  readTaskRow,
  taskRowToEntity,
} from "./drizzle-task-row";

const ENDED_STATUSES: readonly TaskStatus[] = [
  "succeeded",
  "failed",
  "cancelled",
];

export class DrizzleTaskRepo implements TaskRepo {
  constructor(private readonly logger: Logger = noopLogger) {}

  private toEntities(rows: readonly TaskRow[]): TaskEntity[] {
    return readRowsSkippingUnreadable(
      rows,
      readTaskRow,
      this.logger,
      describeTaskRow,
    );
  }

  async lock(id: UuidV7, dbExecutor: DbExecutor) {
    const [row] = await dbExecutor
      .select()
      .from(tasks)
      .where(eq(tasks.id, id))
      .limit(1)
      .for("update");
    return row ? taskRowToEntity(row) : null;
  }

  async load(id: UuidV7, dbExecutor?: DbExecutor) {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select()
      .from(tasks)
      .where(eq(tasks.id, id))
      .limit(1);
    return row ? taskRowToEntity(row) : null;
  }

  async loadRunFacts(id: UuidV7, dbExecutor?: DbExecutor) {
    return await loadTaskRunFacts(dbExecutor ?? getDb(), id, this.logger);
  }

  async loadProjectId(id: UuidV7, dbExecutor?: DbExecutor) {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select({ projectId: tasks.projectId })
      .from(tasks)
      .where(eq(tasks.id, id))
      .limit(1);
    return row ? parseUuidV7(row.projectId) : null;
  }

  async loadLatestStatusByWorkItemIds(
    workItemIds: UuidV7[],
    dbExecutor?: DbExecutor,
  ) {
    const latest = new Map<UuidV7, TaskStatus>();
    if (workItemIds.length === 0) {
      return latest;
    }
    const db = dbExecutor ?? getDb();
    const rows = await db
      .selectDistinctOn([tasks.workItemId], {
        workItemId: tasks.workItemId,
        status: effectiveTaskStatusSql(),
      })
      .from(tasks)
      .where(inArray(tasks.workItemId, workItemIds))
      .orderBy(tasks.workItemId, desc(tasks.createdAt), desc(tasks.id));
    for (const row of rows) {
      latest.set(row.workItemId as UuidV7, row.status);
    }
    return latest;
  }

  async create(task: TaskEntity, dbExecutor?: DbExecutor) {
    const db = dbExecutor ?? getDb();
    const [row] = await db.insert(tasks).values(toRow(task)).returning();
    if (!row) {
      throw new PersistenceError(
        `Failed to create task ${task.id}`,
        "TASK_CREATE_FAILED",
      );
    }
    return taskRowToEntity(row);
  }

  addMemberships: TaskRepo["addMemberships"] = insertTaskMemberships;

  listMemberships: TaskRepo["listMemberships"] = selectTaskMemberships;

  async findLatestSucceededScheduledFor(
    scheduleId: UuidV7,
    dbExecutor?: DbExecutor,
  ) {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select({ scheduledFor: tasks.scheduledFor })
      .from(tasks)
      .where(
        and(
          eq(tasks.startedByScheduleId, scheduleId),
          eq(tasks.status, "succeeded"),
          isNotNull(tasks.scheduledFor),
        ),
      )
      .orderBy(desc(tasks.scheduledFor))
      .limit(1);
    return row?.scheduledFor ?? null;
  }

  listPrunableScheduled: TaskRepo["listPrunableScheduled"] = async (
    policy,
    limit,
    dbExecutor,
  ) => await selectPrunableScheduled(policy, limit, dbExecutor ?? getDb());

  lockPrunableScheduled: TaskRepo["lockPrunableScheduled"] =
    lockPrunableScheduled;

  lockConcurrencyGroups: TaskRepo["lockConcurrencyGroups"] =
    lockConcurrencyGroupsInOrder;

  tryLockConcurrencyGroup: TaskRepo["tryLockConcurrencyGroup"] =
    tryLockConcurrencyGroup;

  listWaitingMemberships: TaskRepo["listWaitingMemberships"] =
    selectWaitingMemberships;

  async lockSpawnedWorkItems(taskId: UuidV7, dbExecutor: DbExecutor) {
    const key = `task-spawned-work-items:${taskId}`;
    await dbExecutor.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`,
    );
  }

  async listLiveInConcurrencyGroup(
    group: ConcurrencyGroupKey,
    dbExecutor: DbExecutor,
  ) {
    const rows = await dbExecutor
      .select({ task: tasks })
      .from(tasks)
      .innerJoin(
        taskConcurrencyGroups,
        eq(taskConcurrencyGroups.taskId, tasks.id),
      )
      .where(
        and(
          eq(taskConcurrencyGroups.concurrencyGroupId, group.groupId),
          eq(taskConcurrencyGroups.scope, group.scope),
          notInArray(tasks.status, [...ENDED_STATUSES]),
        ),
      )
      .orderBy(asc(tasks.createdAt), asc(tasks.id));
    return this.toEntities(rows.map((row) => row.task));
  }

  async lockWaitingInConcurrencyGroups(
    groups: readonly ConcurrencyGroupKey[],
    dbExecutor: DbExecutor,
  ) {
    if (groups.length === 0) {
      return [];
    }
    return this.toEntities(
      await waitingInConcurrencyGroups(groups, dbExecutor),
    );
  }

  async lockWaitingForWorkByWorkItemIds(
    workItemIds: UuidV7[],
    dbExecutor: DbExecutor,
  ) {
    if (workItemIds.length === 0) {
      return [];
    }
    const rows = await dbExecutor
      .select()
      .from(tasks)
      .where(
        and(
          inArray(tasks.workItemId, workItemIds),
          eq(tasks.status, "waiting_for_work"),
        ),
      )
      .orderBy(asc(tasks.createdAt), asc(tasks.id))
      .for("update");
    return this.toEntities(rows);
  }

  async lockByConversationId(conversationId: UuidV7, dbExecutor: DbExecutor) {
    const [row] = await dbExecutor
      .select()
      .from(tasks)
      .where(eq(tasks.conversationId, conversationId))
      .orderBy(desc(tasks.createdAt), desc(tasks.id))
      .limit(1)
      .for("update");
    return row ? taskRowToEntity(row) : null;
  }

  async findLatestByConversationId(
    conversationId: UuidV7,
    dbExecutor?: DbExecutor,
  ) {
    const [row] = await (dbExecutor ?? getDb())
      .select()
      .from(tasks)
      .where(eq(tasks.conversationId, conversationId))
      .orderBy(desc(tasks.createdAt), desc(tasks.id))
      .limit(1);
    return row ? taskRowToEntity(row) : null;
  }

  async listLiveByConversationId(
    conversationId: UuidV7,
    dbExecutor: DbExecutor,
  ) {
    const rows = await dbExecutor
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.conversationId, conversationId),
          notInArray(tasks.status, [...ENDED_STATUSES]),
        ),
      )
      .orderBy(asc(tasks.createdAt), asc(tasks.id));
    return this.toEntities(rows);
  }

  async findLatestStatusByConversationIds(
    conversationIds: UuidV7[],
    dbExecutor?: DbExecutor,
  ) {
    if (conversationIds.length === 0) {
      return new Map<UuidV7, TaskStatus>();
    }
    const rows = await (dbExecutor ?? getDb())
      .selectDistinctOn([tasks.conversationId], {
        conversationId: tasks.conversationId,
        status: tasks.status,
      })
      .from(tasks)
      .where(inArray(tasks.conversationId, conversationIds))
      .orderBy(tasks.conversationId, desc(tasks.createdAt), desc(tasks.id));
    return new Map(
      rows.flatMap((row) =>
        row.conversationId
          ? [[parseUuidV7(row.conversationId), row.status] as const]
          : [],
      ),
    );
  }

  listConversationTasks = (conversationId: UuidV7, dbExecutor?: DbExecutor) =>
    loadConversationTasks(dbExecutor ?? getDb(), conversationId);

  async listIdsByConversationId(
    conversationId: UuidV7,
    dbExecutor?: DbExecutor,
  ) {
    const rows = await (dbExecutor ?? getDb())
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.conversationId, conversationId))
      .orderBy(asc(tasks.createdAt), asc(tasks.id));
    return rows.map((row) => parseUuidV7(row.id));
  }

  async save(task: TaskEntity, dbExecutor?: DbExecutor) {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .update(tasks)
      .set({
        status: task.status,
        resultJson: task.resultJson,
        errorJson: task.errorJson,
        conversationId: task.conversationId,
        maxTurns: task.maxTurns,
        grants: task.grants,
        heldWorkItemChangesJson: task.heldWorkItemChanges,
        updatedAt: task.updatedAt,
      })
      .where(eq(tasks.id, task.id))
      .returning();
    if (!row) {
      throw new PersistenceError(
        `Failed to save task ${task.id}`,
        "TASK_SAVE_FAILED",
      );
    }
    return taskRowToEntity(row);
  }

  async deleteMany(ids: UuidV7[], dbExecutor?: DbExecutor) {
    if (ids.length === 0) {
      return 0;
    }
    const db = dbExecutor ?? getDb();
    return await db.transaction(async (tx) => {
      await tx.delete(taskRuns).where(inArray(taskRuns.taskId, ids));
      const rows = await tx
        .delete(tasks)
        .where(inArray(tasks.id, ids))
        .returning({ id: tasks.id });
      return rows.length;
    });
  }

  async deleteByProjectId(projectId: UuidV7, dbExecutor?: DbExecutor) {
    const db = dbExecutor ?? getDb();
    return await db.transaction(async (tx) => {
      await tx.delete(taskRuns).where(eq(taskRuns.projectId, projectId));
      const rows = await tx
        .delete(tasks)
        .where(eq(tasks.projectId, projectId))
        .returning({ id: tasks.id });
      return rows.length;
    });
  }
}
