import { and, asc, eq, isNull, ne } from "drizzle-orm";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  nodeVisits,
  standaloneConversationTurns,
  standaloneTurnConcurrencyGroups,
  inboundEventDispatches,
  automations,
  automationEventRules,
} from "@scarn/core/lib/db/schema";
import type {
  ConcurrencyGroupKey,
  TaskMembership,
} from "@scarn/core/tasks/task/application/task-repo";
import { PersistenceError } from "@scarn/core/lib/errors";
import type {
  HeldConversationTurn,
  NewStandaloneConversationTurn,
  StandaloneConversationTurn,
  StandaloneConversationTurnOutcome,
  StandaloneConversationTurnRepo,
} from "../application/standalone-conversation-turn-repo";
import { readStoredStandaloneConversationTurnInput } from "../contracts/standalone-conversation-turn-stored";

type TurnRow = typeof standaloneConversationTurns.$inferSelect;

const toTurn = (row: TurnRow): StandaloneConversationTurn => {
  const input = readStoredStandaloneConversationTurnInput(row.inputJson);
  if (!input.success) {
    throw new PersistenceError(
      `Standalone conversation turn ${row.id} is unreadable: ${input.reason}`,
      "STANDALONE_CONVERSATION_TURN_ROW_UNREADABLE",
    );
  }
  return {
    ...row,
    id: row.id as UuidV7,
    projectId: row.projectId as UuidV7,
    conversationId: row.conversationId as UuidV7,
    stepDefinitionId: row.stepDefinitionId as UuidV7,
    startedByAutomationId: row.startedByAutomationId as UuidV7 | null,
    startedByEventRuleId: row.startedByEventRuleId as UuidV7,
    taskId: row.taskId as UuidV7 | null,
    state: row.state as StandaloneConversationTurn["state"],
    inputJson: input.value,
  };
};

const turnId = (turn: HeldConversationTurn): UuidV7 =>
  turn.kind === "standalone" ? turn.turnId : turn.visitId;

export class DrizzleStandaloneConversationTurnRepo implements StandaloneConversationTurnRepo {
  async isLiveOwner(
    owner: { projectId: UuidV7; automationId: UuidV7; eventRuleId: UuidV7 },
    tx: DbExecutor,
  ) {
    const [row] = await tx
      .select({ id: automationEventRules.id })
      .from(automationEventRules)
      .innerJoin(
        automations,
        eq(automations.id, automationEventRules.automationId),
      )
      .where(
        and(
          eq(automations.projectId, owner.projectId),
          eq(automationEventRules.automationId, owner.automationId),
          eq(automationEventRules.id, owner.eventRuleId),
          isNull(automationEventRules.removedAt),
        ),
      );
    return row !== undefined;
  }

  async reserve(
    turnId: UuidV7,
    memberships: readonly TaskMembership[],
    holding: boolean,
    tx: DbExecutor,
  ) {
    if (memberships.length === 0) return;
    await tx.insert(standaloneTurnConcurrencyGroups).values(
      memberships.map(({ group, scope }) => ({
        turnId,
        concurrencyGroupId: group.id,
        scope,
        holding,
      })),
    );
  }

  async releaseReservations(turnId: UuidV7, tx: DbExecutor) {
    await tx
      .delete(standaloneTurnConcurrencyGroups)
      .where(eq(standaloneTurnConcurrencyGroups.turnId, turnId));
  }

  async countReservations(
    group: ConcurrencyGroupKey,
    tx: DbExecutor,
    excluding?: UuidV7,
  ) {
    const rows = await tx
      .select({ holding: standaloneTurnConcurrencyGroups.holding })
      .from(standaloneTurnConcurrencyGroups)
      .where(
        and(
          eq(standaloneTurnConcurrencyGroups.concurrencyGroupId, group.groupId),
          eq(standaloneTurnConcurrencyGroups.scope, group.scope),
          excluding
            ? ne(standaloneTurnConcurrencyGroups.turnId, excluding)
            : undefined,
        ),
      );
    return {
      holding: rows.filter((row) => row.holding).length,
      waiting: rows.filter((row) => !row.holding).length,
    };
  }

  async create(turn: NewStandaloneConversationTurn, tx: DbExecutor) {
    const [row] = await tx
      .insert(standaloneConversationTurns)
      .values({
        ...turn,
        state: "pending",
        taskId: null,
        reason: null,
        updatedAt: turn.createdAt,
      })
      .returning();
    if (!row) {
      throw new PersistenceError(
        `Failed to create standalone conversation turn ${turn.id}`,
        "STANDALONE_CONVERSATION_TURN_CREATE_FAILED",
      );
    }
    return toTurn(row);
  }

  async load(id: UuidV7, tx: DbExecutor) {
    const [row] = await tx
      .select()
      .from(standaloneConversationTurns)
      .where(eq(standaloneConversationTurns.id, id));
    return row ? toTurn(row) : null;
  }

  async listHeld(conversationId: UuidV7, tx: DbExecutor) {
    const pending = await tx
      .select({
        turnId: standaloneConversationTurns.id,
        createdAt: standaloneConversationTurns.createdAt,
      })
      .from(standaloneConversationTurns)
      .where(
        and(
          eq(standaloneConversationTurns.conversationId, conversationId),
          eq(standaloneConversationTurns.state, "pending"),
        ),
      )
      .orderBy(
        asc(standaloneConversationTurns.createdAt),
        asc(standaloneConversationTurns.id),
      );
    const visits = await tx
      .select({
        visitId: nodeVisits.id,
        pipelineRunId: nodeVisits.pipelineRunId,
        createdAt: nodeVisits.createdAt,
      })
      .from(nodeVisits)
      .where(
        and(
          eq(nodeVisits.conversationId, conversationId),
          eq(nodeVisits.status, "active"),
          isNull(nodeVisits.taskId),
        ),
      );
    const held: HeldConversationTurn[] = [
      ...pending.map((row) => ({
        kind: "standalone" as const,
        turnId: row.turnId as UuidV7,
        createdAt: row.createdAt,
      })),
      ...visits.map((row) => ({
        kind: "pipeline" as const,
        visitId: row.visitId as UuidV7,
        pipelineRunId: row.pipelineRunId as UuidV7,
        createdAt: row.createdAt,
      })),
    ];
    return held.sort(
      (a, b) =>
        a.createdAt.getTime() - b.createdAt.getTime() ||
        (turnId(a) < turnId(b) ? -1 : turnId(a) > turnId(b) ? 1 : 0),
    );
  }

  async finish(
    id: UuidV7,
    outcome: StandaloneConversationTurnOutcome,
    now: Date,
    tx: DbExecutor,
  ) {
    const [row] = await tx
      .update(standaloneConversationTurns)
      .set({
        state: outcome.state,
        taskId: outcome.state === "started" ? outcome.taskId : null,
        reason: outcome.state === "skipped" ? outcome.reason : null,
        updatedAt: now,
      })
      .where(
        and(
          eq(standaloneConversationTurns.id, id),
          eq(standaloneConversationTurns.state, "pending"),
        ),
      )
      .returning({ id: standaloneConversationTurns.id });
    if (row) await this.releaseReservations(id, tx);
    if (row && outcome.state === "started") {
      await tx
        .update(inboundEventDispatches)
        .set({ taskId: outcome.taskId, outcome: "started", reason: null })
        .where(eq(inboundEventDispatches.turnId, id));
    } else if (row) {
      await tx
        .update(inboundEventDispatches)
        .set({
          outcome: "skipped",
          reason:
            outcome.state === "skipped"
              ? outcome.reason
              : "conversation_turn_cancelled",
        })
        .where(eq(inboundEventDispatches.turnId, id));
    }
    return row !== undefined;
  }
}
