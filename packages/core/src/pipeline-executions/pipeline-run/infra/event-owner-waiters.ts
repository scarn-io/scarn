import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  concurrencyGroups,
  pipelineRuns,
  nodeVisits,
  standaloneConversationTurns,
  standaloneTurnConcurrencyGroups,
  taskConcurrencyGroups,
  tasks,
} from "@scarn/core/lib/db/schema";
import type { ConcurrencyGroupKey } from "@scarn/core/tasks/task/application/task-repo";
import {
  taskInEventRuleScope,
  type EventRuleAdmissionOwner,
} from "./event-rule-admission-queries";

export const listStandaloneReservationGroups = (
  turnId: UuidV7,
  tx: DbExecutor,
) =>
  tx
    .select({
      concurrencyGroupId: standaloneTurnConcurrencyGroups.concurrencyGroupId,
      scope: standaloneTurnConcurrencyGroups.scope,
    })
    .from(standaloneTurnConcurrencyGroups)
    .where(eq(standaloneTurnConcurrencyGroups.turnId, turnId));

/** The owner's waiters in its admission scope only, oldest first. */
export const listEventOwnerWaiters = async (
  owner: EventRuleAdmissionOwner,
  tx: DbExecutor,
) => {
  const [runs, waitingTasks, turns, visits] = await Promise.all([
    tx
      .select({ id: pipelineRuns.id, createdAt: pipelineRuns.createdAt })
      .from(pipelineRuns)
      .where(
        and(
          eq(pipelineRuns.projectId, owner.projectId),
          eq(pipelineRuns.startedByEventRuleId, owner.eventRuleId),
          eq(pipelineRuns.admissionScope, owner.scope),
          inArray(pipelineRuns.status, ["active", "waiting"]),
          isNull(pipelineRuns.startedAt),
        ),
      ),
    tx
      .select({ id: tasks.id, createdAt: tasks.createdAt })
      .from(tasks)
      .where(
        and(
          eq(tasks.projectId, owner.projectId),
          eq(tasks.startedByEventRuleId, owner.eventRuleId),
          isNull(tasks.pipelineRunId),
          eq(tasks.status, "waiting_for_concurrency_slot"),
          taskInEventRuleScope(owner),
        ),
      ),
    tx
      .select({
        id: standaloneConversationTurns.id,
        createdAt: standaloneConversationTurns.createdAt,
        conversationId: standaloneConversationTurns.conversationId,
      })
      .from(standaloneConversationTurns)
      .where(
        and(
          eq(standaloneConversationTurns.projectId, owner.projectId),
          eq(
            standaloneConversationTurns.startedByEventRuleId,
            owner.eventRuleId,
          ),
          eq(standaloneConversationTurns.admissionScope, owner.scope),
          eq(standaloneConversationTurns.state, "pending"),
        ),
      ),
    tx
      .select({
        id: nodeVisits.id,
        pipelineRunId: nodeVisits.pipelineRunId,
        conversationId: nodeVisits.conversationId,
        createdAt: nodeVisits.createdAt,
      })
      .from(nodeVisits)
      .innerJoin(pipelineRuns, eq(pipelineRuns.id, nodeVisits.pipelineRunId))
      .where(
        and(
          eq(pipelineRuns.projectId, owner.projectId),
          eq(pipelineRuns.startedByEventRuleId, owner.eventRuleId),
          eq(pipelineRuns.admissionScope, owner.scope),
          inArray(pipelineRuns.status, ["active", "waiting"]),
          isNotNull(pipelineRuns.startedAt),
          eq(nodeVisits.status, "active"),
          eq(nodeVisits.nodeKind, "step"),
          isNotNull(nodeVisits.conversationId),
          isNull(nodeVisits.taskId),
        ),
      ),
  ]);
  return [
    ...runs.map((row) => ({ ...row, kind: "pipeline" as const })),
    ...waitingTasks.map((row) => ({ ...row, kind: "task" as const })),
    ...turns.map((row) => ({ ...row, kind: "turn" as const })),
    ...visits.map((row) => ({ ...row, kind: "visit" as const })),
  ].sort(
    (a, b) =>
      a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
  );
};

/** Includes reservation-only waiters: there may be no real Task yet. */
export const eventOwnersWaitingInGroups = async (
  groups: readonly ConcurrencyGroupKey[],
  tx: DbExecutor,
): Promise<EventRuleAdmissionOwner[]> => {
  if (groups.length === 0) return [];
  const [taskOwners, turnOwners] = await Promise.all([
    tx
      .selectDistinct({
        projectId: tasks.projectId,
        eventRuleId: tasks.startedByEventRuleId,
        scope: sql<string | null>`(
          select ${taskConcurrencyGroups.scope}
          from ${taskConcurrencyGroups}
          join ${concurrencyGroups}
            on ${concurrencyGroups.id} = ${taskConcurrencyGroups.concurrencyGroupId}
          where ${taskConcurrencyGroups.taskId} = ${tasks.id}
            and ${concurrencyGroups.kind} = 'event_rule'
          limit 1
        )`,
      })
      .from(tasks)
      .innerJoin(
        taskConcurrencyGroups,
        eq(taskConcurrencyGroups.taskId, tasks.id),
      )
      .where(
        and(
          eq(tasks.status, "waiting_for_concurrency_slot"),
          isNull(tasks.pipelineRunId),
          or(
            ...groups.map((group) =>
              and(
                eq(taskConcurrencyGroups.concurrencyGroupId, group.groupId),
                eq(taskConcurrencyGroups.scope, group.scope),
              ),
            ),
          ),
        ),
      ),
    tx
      .selectDistinct({
        projectId: standaloneConversationTurns.projectId,
        eventRuleId: standaloneConversationTurns.startedByEventRuleId,
        scope: standaloneConversationTurns.admissionScope,
      })
      .from(standaloneConversationTurns)
      .innerJoin(
        standaloneTurnConcurrencyGroups,
        eq(
          standaloneTurnConcurrencyGroups.turnId,
          standaloneConversationTurns.id,
        ),
      )
      .where(
        and(
          eq(standaloneConversationTurns.state, "pending"),
          or(
            ...groups.map((group) =>
              and(
                eq(
                  standaloneTurnConcurrencyGroups.concurrencyGroupId,
                  group.groupId,
                ),
                eq(standaloneTurnConcurrencyGroups.scope, group.scope),
              ),
            ),
          ),
        ),
      ),
  ]);
  const owners = new Map<string, EventRuleAdmissionOwner>();
  for (const row of [...taskOwners, ...turnOwners]) {
    if (!row.eventRuleId) continue;
    const scope = row.scope ?? "";
    owners.set(`${row.eventRuleId}:${scope}`, {
      projectId: parseUuidV7(row.projectId),
      eventRuleId: parseUuidV7(row.eventRuleId),
      scope,
    });
  }
  return [...owners.values()];
};
