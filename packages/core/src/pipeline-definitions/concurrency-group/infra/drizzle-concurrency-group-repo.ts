import {
  and,
  arrayContains,
  asc,
  count,
  eq,
  inArray,
  isNull,
  notInArray,
  sql,
} from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  automations,
  automationSchedules,
  concurrencyGroups,
  stepDefinitions,
  taskConcurrencyGroups,
  tasks,
} from "@scarn/core/lib/db/schema";
import { PersistenceError } from "@scarn/core/lib/errors";
import {
  noConcurrencyGroupReferences,
  type ConcurrencyGroupReferences,
  type ConcurrencyGroupRepo,
} from "../application/concurrency-group-repo";
import {
  chatConfigGroupNames,
  chatConfigsJoiningGroup,
} from "./chat-config-group-references";
import {
  eventRuleGroupNames,
  eventRulesJoiningGroup,
} from "./event-rule-group-references";
import {
  ConcurrencyGroupEntity,
  type ConcurrencyGroupKind,
} from "../domain/concurrency-group-entity";

const concurrencyGroupFromRow = (
  row: typeof concurrencyGroups.$inferSelect,
): ConcurrencyGroupEntity =>
  ConcurrencyGroupEntity.rehydrate({
    id: parseUuidV7(row.id),
    projectId: parseUuidV7(row.projectId),
    kind: row.kind,
    name: row.name,
    per: row.per,
    limit:
      row.max === null || row.waiting === null
        ? null
        : { max: row.max, waiting: row.waiting },
    description: row.description,
    deletedAt: row.deletedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });

const toConcurrencyGroupRow = (
  group: ConcurrencyGroupEntity,
): typeof concurrencyGroups.$inferInsert => ({
  id: group.id,
  projectId: group.projectId,
  kind: group.kind,
  name: group.name,
  per: group.per,
  max: group.limit?.max ?? null,
  waiting: group.limit?.waiting ?? null,
  description: group.description,
  deletedAt: group.deletedAt,
  createdAt: group.createdAt,
  updatedAt: group.updatedAt,
});

const groupTarget = [
  concurrencyGroups.projectId,
  concurrencyGroups.kind,
  concurrencyGroups.name,
];

const ENDED_TASK_STATUSES = ["succeeded", "failed", "cancelled"] as const;

const selectGroup = async (
  group: { projectId: UuidV7; kind: ConcurrencyGroupKind; name: string },
  dbExecutor: DbExecutor,
) => {
  const [row] = await dbExecutor
    .select()
    .from(concurrencyGroups)
    .where(
      and(
        eq(concurrencyGroups.projectId, group.projectId),
        eq(concurrencyGroups.kind, group.kind),
        eq(concurrencyGroups.name, group.name),
      ),
    )
    .limit(1)
    .for("key share");
  return row;
};

export class DrizzleConcurrencyGroupRepo implements ConcurrencyGroupRepo {
  async upsert(group: ConcurrencyGroupEntity, dbExecutor: DbExecutor) {
    const row = toConcurrencyGroupRow(group);
    const [stored] = await dbExecutor
      .insert(concurrencyGroups)
      .values(row)
      .onConflictDoUpdate({
        target: groupTarget,
        set: {
          per: row.per,
          max: row.max,
          waiting: row.waiting,
          description: row.description,
          deletedAt: null,
          updatedAt: group.updatedAt,
        },
      })
      .returning();
    if (!stored) {
      throw new PersistenceError(
        `Failed to upsert concurrency group ${group.projectId}/${group.kind}/${group.name}`,
        "CONCURRENCY_GROUP_UPSERT_FAILED",
      );
    }
    return concurrencyGroupFromRow(stored);
  }

  async lockOrCreate(
    candidate: ConcurrencyGroupEntity,
    dbExecutor: DbExecutor,
  ) {
    await dbExecutor
      .insert(concurrencyGroups)
      .values(toConcurrencyGroupRow(candidate))
      .onConflictDoNothing({ target: groupTarget });
    const [row] = await dbExecutor
      .select()
      .from(concurrencyGroups)
      .where(
        and(
          eq(concurrencyGroups.projectId, candidate.projectId),
          eq(concurrencyGroups.kind, candidate.kind),
          eq(concurrencyGroups.name, candidate.name),
        ),
      )
      .limit(1)
      .for("update");
    if (!row) {
      throw new PersistenceError(
        `Failed to find or create concurrency group ${candidate.projectId}/${candidate.kind}/${candidate.name}`,
        "CONCURRENCY_GROUP_CREATE_FAILED",
      );
    }
    return concurrencyGroupFromRow(row);
  }

  async findOrCreate(
    candidate: ConcurrencyGroupEntity,
    dbExecutor: DbExecutor,
  ) {
    const existing = await selectGroup(candidate, dbExecutor);
    if (existing) {
      return concurrencyGroupFromRow(existing);
    }
    const [inserted] = await dbExecutor
      .insert(concurrencyGroups)
      .values(toConcurrencyGroupRow(candidate))
      .onConflictDoNothing({ target: groupTarget })
      .returning();
    const row = inserted ?? (await selectGroup(candidate, dbExecutor));
    if (!row) {
      throw new PersistenceError(
        `Failed to find or create concurrency group ${candidate.projectId}/${candidate.kind}/${candidate.name}`,
        "CONCURRENCY_GROUP_CREATE_FAILED",
      );
    }
    return concurrencyGroupFromRow(row);
  }

  async countLiveMembers(groupId: UuidV7, dbExecutor: DbExecutor) {
    const [row] = await dbExecutor
      .select({ live: count() })
      .from(taskConcurrencyGroups)
      .innerJoin(tasks, eq(tasks.id, taskConcurrencyGroups.taskId))
      .where(
        and(
          eq(taskConcurrencyGroups.concurrencyGroupId, groupId),
          notInArray(tasks.status, [...ENDED_TASK_STATUSES]),
        ),
      );
    return row?.live ?? 0;
  }

  async softDelete(
    group: { projectId: UuidV7; kind: ConcurrencyGroupKind; name: string },
    now: Date,
    dbExecutor: DbExecutor,
  ) {
    await dbExecutor
      .update(concurrencyGroups)
      .set({ deletedAt: now, updatedAt: now })
      .where(
        and(
          eq(concurrencyGroups.projectId, group.projectId),
          eq(concurrencyGroups.kind, group.kind),
          eq(concurrencyGroups.name, group.name),
          isNull(concurrencyGroups.deletedAt),
        ),
      );
  }

  async findByName(
    group: { projectId: UuidV7; kind: ConcurrencyGroupKind; name: string },
    dbExecutor?: DbExecutor,
  ) {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select()
      .from(concurrencyGroups)
      .where(
        and(
          eq(concurrencyGroups.projectId, group.projectId),
          eq(concurrencyGroups.kind, group.kind),
          eq(concurrencyGroups.name, group.name),
        ),
      )
      .limit(1);
    return row ? concurrencyGroupFromRow(row) : null;
  }

  async listLiveWithCounts(
    filter: { projectId: UuidV7; kind?: ConcurrencyGroupKind; name?: string },
    dbExecutor?: DbExecutor,
  ) {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select({
        group: concurrencyGroups,
        liveTasks: sql<number>`count(${tasks.id}) filter (where ${tasks.status} <> 'waiting_for_concurrency_slot')::int`,
        waitingTasks: sql<number>`count(${tasks.id}) filter (where ${tasks.status} = 'waiting_for_concurrency_slot')::int`,
      })
      .from(concurrencyGroups)
      .leftJoin(
        taskConcurrencyGroups,
        eq(taskConcurrencyGroups.concurrencyGroupId, concurrencyGroups.id),
      )
      .leftJoin(
        tasks,
        and(
          eq(tasks.id, taskConcurrencyGroups.taskId),
          notInArray(tasks.status, [...ENDED_TASK_STATUSES]),
        ),
      )
      .where(
        and(
          eq(concurrencyGroups.projectId, filter.projectId),
          isNull(concurrencyGroups.deletedAt),
          filter.kind ? eq(concurrencyGroups.kind, filter.kind) : undefined,
          filter.name === undefined
            ? undefined
            : eq(concurrencyGroups.name, filter.name),
        ),
      )
      .groupBy(concurrencyGroups.id)
      .orderBy(asc(concurrencyGroups.kind), asc(concurrencyGroups.name));
    return rows.map((row) => ({
      group: concurrencyGroupFromRow(row.group),
      liveTasks: row.liveTasks,
      waitingTasks: row.waitingTasks,
    }));
  }

  async findNamedForShare(
    group: { projectId: UuidV7; names: readonly string[] },
    dbExecutor: DbExecutor,
  ) {
    if (group.names.length === 0) {
      return [];
    }
    const rows = await dbExecutor
      .select()
      .from(concurrencyGroups)
      .where(
        and(
          eq(concurrencyGroups.projectId, group.projectId),
          eq(concurrencyGroups.kind, "named"),
          inArray(concurrencyGroups.name, [...group.names]),
        ),
      )
      .orderBy(asc(concurrencyGroups.name))
      .for("key share");
    return rows.map(concurrencyGroupFromRow);
  }

  async listReferences(
    group: { projectId: UuidV7; name: string },
    dbExecutor?: DbExecutor,
  ): Promise<ConcurrencyGroupReferences> {
    const db = dbExecutor ?? getDb();
    const schedules = await db
      .select({ id: automationSchedules.id })
      .from(automationSchedules)
      .innerJoin(
        automations,
        eq(automations.id, automationSchedules.automationId),
      )
      .where(
        and(
          eq(automations.projectId, group.projectId),
          isNull(automationSchedules.removedAt),
          arrayContains(automationSchedules.concurrencyGroupKeys, [group.name]),
        ),
      )
      .orderBy(asc(automationSchedules.id));
    const rows = await db
      .selectDistinct({ key: stepDefinitions.key })
      .from(stepDefinitions)
      .where(
        and(
          eq(stepDefinitions.projectId, group.projectId),
          eq(stepDefinitions.status, "active"),
          sql`${stepDefinitions.concurrencyGroupsJson} @> ${JSON.stringify([group.name])}::jsonb`,
        ),
      )
      .orderBy(asc(stepDefinitions.key));
    const chatConfigs = await chatConfigsJoiningGroup(
      db,
      group.projectId,
      group.name,
    );
    const eventRules = await eventRulesJoiningGroup(db, group.projectId, group.name);
    return {
      stepKeys: rows.map((row) => row.key),
      scheduleIds: schedules.map((row) => parseUuidV7(row.id)),
      eventRuleIds: eventRules.map((row) => parseUuidV7(row.id)),
      chatConfigs,
    };
  }

  async listReferencesByName(projectId: UuidV7, dbExecutor?: DbExecutor) {
    const db = dbExecutor ?? getDb();
    const eventRules = await eventRuleGroupNames(db, projectId);
    const scheduleName = sql<string>`unnest(${automationSchedules.concurrencyGroupKeys})`;
    const schedules = await db
      .select({ id: automationSchedules.id, name: scheduleName })
      .from(automationSchedules)
      .innerJoin(
        automations,
        eq(automations.id, automationSchedules.automationId),
      )
      .where(
        and(
          eq(automations.projectId, projectId),
          isNull(automationSchedules.removedAt),
        ),
      )
      .orderBy(asc(automationSchedules.id));
    const stepName = sql<string>`jsonb_array_elements_text(${stepDefinitions.concurrencyGroupsJson})`;
    const steps = await db
      .selectDistinct({ key: stepDefinitions.key, name: stepName })
      .from(stepDefinitions)
      .where(
        and(
          eq(stepDefinitions.projectId, projectId),
          eq(stepDefinitions.status, "active"),
        ),
      )
      .orderBy(asc(stepDefinitions.key));
    const chatConfigs = await chatConfigGroupNames(db, projectId);
    const byName = new Map<string, ConcurrencyGroupReferences>();
    const entry = (name: string) => {
      const existing = byName.get(name);
      if (existing) {
        return existing;
      }
      const created = noConcurrencyGroupReferences();
      byName.set(name, created);
      return created;
    };
    for (const row of steps) {
      entry(row.name).stepKeys.push(row.key);
    }
    for (const row of schedules) {
      entry(row.name).scheduleIds.push(parseUuidV7(row.id));
    }
    for (const row of eventRules) {
      entry(row.name).eventRuleIds.push(parseUuidV7(row.id));
    }
    for (const row of chatConfigs) {
      entry(row.name).chatConfigs.push(row.source);
    }
    return byName;
  }

  async loadMany(ids: readonly UuidV7[], dbExecutor?: DbExecutor) {
    if (ids.length === 0) {
      return [];
    }
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select()
      .from(concurrencyGroups)
      .where(inArray(concurrencyGroups.id, [...ids]))
      .orderBy(asc(concurrencyGroups.id));
    return rows.map(concurrencyGroupFromRow);
  }
}
