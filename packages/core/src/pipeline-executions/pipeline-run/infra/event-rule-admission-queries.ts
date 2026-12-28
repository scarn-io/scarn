import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  automationEventRules,
  automations,
  concurrencyGroups,
  pipelineRuns,
  standaloneConversationTurns,
  standaloneTurnConcurrencyGroups,
  taskConcurrencyGroups,
  tasks,
} from "@scarn/core/lib/db/schema";
import { eventRuleConcurrencyLockKey } from "@scarn/core/tasks/task/application/concurrency-group-lock-order";

/**
 * An event rule's admission scope: `scope` is `''` when the rule has no
 * `concurrency.key` (the limit covers the whole rule), else the key the
 * event resolved. Different scopes never block each other.
 */
export type EventRuleAdmissionOwner = {
  projectId: UuidV7;
  eventRuleId: UuidV7;
  scope: string;
};

/**
 * Whether a standalone Task is in the owner's scope: a Task carries its
 * scope on its `event_rule` group membership.
 */
export const taskInEventRuleScope = (owner: EventRuleAdmissionOwner): SQL =>
  sql`exists (
    select 1
    from ${taskConcurrencyGroups}
    join ${concurrencyGroups}
      on ${concurrencyGroups.id} = ${taskConcurrencyGroups.concurrencyGroupId}
    where ${taskConcurrencyGroups.taskId} = ${tasks.id}
      and ${concurrencyGroups.kind} = 'event_rule'
      and ${concurrencyGroups.name} = ${owner.eventRuleId}
      and ${taskConcurrencyGroups.scope} = ${owner.scope}
  )`;

export const hasWaitingStandaloneReservation = async (
  turnIds: readonly UuidV7[],
  tx: DbExecutor,
): Promise<boolean> => {
  if (turnIds.length === 0) return false;
  const [row] = await tx
    .select({ id: standaloneTurnConcurrencyGroups.turnId })
    .from(standaloneTurnConcurrencyGroups)
    .where(
      and(
        inArray(standaloneTurnConcurrencyGroups.turnId, [...turnIds]),
        eq(standaloneTurnConcurrencyGroups.holding, false),
      ),
    )
    .limit(1);
  return row !== undefined;
};

export const findEventRuleAdmissionOwner = async (
  eventRuleId: UuidV7,
  scope: string,
  tx: DbExecutor,
): Promise<EventRuleAdmissionOwner | null> => {
  const [row] = await tx
    .select({ projectId: automations.projectId })
    .from(automationEventRules)
    .innerJoin(
      automations,
      eq(automations.id, automationEventRules.automationId),
    )
    .where(eq(automationEventRules.id, eventRuleId));
  return row
    ? { projectId: parseUuidV7(row.projectId), eventRuleId, scope }
    : null;
};

const lockKeyOf = (owner: EventRuleAdmissionOwner) =>
  eventRuleConcurrencyLockKey(owner.projectId, owner.eventRuleId, owner.scope);

/**
 * The event group's existing mutex, not a second owner-row lock. Blocking
 * acquisition belongs before conversation, named-group and step-group locks.
 * Callers already holding those locks must defer or try, never wait here.
 */
export const lockEventRuleAdmission = async (
  owner: EventRuleAdmissionOwner,
  tx: DbExecutor,
): Promise<void> => {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${lockKeyOf(owner)}, 0))`,
  );
};

/** A handoff under another owner's/conversation's lock must not block. */
export const tryLockEventRuleAdmission = async (
  owner: EventRuleAdmissionOwner,
  tx: DbExecutor,
): Promise<boolean> => {
  const result = await tx.execute<{ locked: boolean }>(
    sql`select pg_try_advisory_xact_lock(hashtextextended(${lockKeyOf(owner)}, 0)) as locked`,
  );
  return result.rows[0]?.locked === true;
};

/** Current limits, including soft-removed owners; no owner-row lock inversion. */
export const readEventRuleAdmissionLimit = async (
  owner: Pick<EventRuleAdmissionOwner, "projectId" | "eventRuleId">,
  tx: DbExecutor,
): Promise<{ max: number; waiting: number } | null> => {
  const [row] = await tx
    .select({
      max: automationEventRules.concurrencyMax,
      waiting: automationEventRules.concurrencyWaiting,
    })
    .from(automationEventRules)
    .innerJoin(
      automations,
      eq(automations.id, automationEventRules.automationId),
    )
    .where(
      and(
        eq(automationEventRules.id, owner.eventRuleId),
        eq(automations.projectId, owner.projectId),
      ),
    );
  return row ?? null;
};

/**
 * One statement/snapshot, without row locks. Admission must hold the owner
 * mutex before using this result. A pipeline counts once, never per child;
 * a keyed turn counts its owner-group reservation, never its intent row.
 * Exclusions transfer an existing reservation or replace leaving Tasks in
 * the same transaction. Started intents have no reservation to count again.
 * Only the owner's scope counts.
 */
export const readEventRuleOccupancy = async (
  owner: EventRuleAdmissionOwner,
  tx: DbExecutor,
  excluding: {
    reservationId?: UuidV7;
    taskIds?: readonly UuidV7[];
  } = {},
): Promise<{ holding: number; waiting: number }> => {
  const excludedTasks = excluding.taskIds?.length
    ? sql`and ${tasks.id} not in (${sql.join(
        excluding.taskIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`
    : sql``;
  const excludedReservation = excluding.reservationId
    ? sql`and ${standaloneConversationTurns.id} <> ${excluding.reservationId}::uuid`
    : sql``;
  const result = await tx.execute<{ holding: number; waiting: number }>(sql`
    select
      count(*) filter (where population.holding)::integer as holding,
      count(*) filter (where not population.holding)::integer as waiting
    from (
      select ${tasks.status} <> 'waiting_for_concurrency_slot' as holding
      from ${tasks}
      where ${tasks.projectId} = ${owner.projectId}
        and ${tasks.startedByEventRuleId} = ${owner.eventRuleId}
        and ${tasks.pipelineRunId} is null
        and ${tasks.status} not in ('succeeded', 'failed', 'cancelled')
        and ${taskInEventRuleScope(owner)}
        ${excludedTasks}
      union all
      select ${standaloneTurnConcurrencyGroups.holding} as holding
      from ${standaloneTurnConcurrencyGroups}
      join ${standaloneConversationTurns}
        on ${standaloneConversationTurns.id} = ${standaloneTurnConcurrencyGroups.turnId}
      join ${concurrencyGroups}
        on ${concurrencyGroups.id} = ${standaloneTurnConcurrencyGroups.concurrencyGroupId}
      where ${standaloneConversationTurns.projectId} = ${owner.projectId}
        and ${standaloneConversationTurns.startedByEventRuleId} = ${owner.eventRuleId}
        and ${concurrencyGroups.projectId} = ${owner.projectId}
        and ${concurrencyGroups.kind} = 'event_rule'
        and ${concurrencyGroups.name} = ${owner.eventRuleId}
        and ${standaloneTurnConcurrencyGroups.scope} = ${owner.scope}
        ${excludedReservation}
      union all
      select ${pipelineRuns.startedAt} is not null as holding
      from ${pipelineRuns}
      where ${pipelineRuns.projectId} = ${owner.projectId}
        and ${pipelineRuns.startedByEventRuleId} = ${owner.eventRuleId}
        and ${pipelineRuns.admissionScope} = ${owner.scope}
        and ${pipelineRuns.status} in ('active', 'waiting')
    ) as population
  `);
  return result.rows[0] ?? { holding: 0, waiting: 0 };
};
