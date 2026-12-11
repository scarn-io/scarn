import { and, asc, eq, isNull } from "drizzle-orm";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { nodeVisits } from "@scarn/core/lib/db/schema";
import type { HeldVisitRef } from "../application/pipeline-run-repo";

/** Points a step visit at the Task its first run created. */
export const setVisitTask = async (
  visitId: UuidV7,
  taskId: UuidV7,
  dbExecutor?: DbExecutor,
): Promise<void> => {
  await (dbExecutor ?? getDb())
    .update(nodeVisits)
    .set({ taskId })
    .where(eq(nodeVisits.id, visitId));
};

/** Points a keyed step visit at its conversation (`node_visits.conversation_id`). */
export const setVisitConversation = async (
  visitId: UuidV7,
  conversationId: UuidV7,
  dbExecutor?: DbExecutor,
): Promise<void> => {
  await (dbExecutor ?? getDb())
    .update(nodeVisits)
    .set({ conversationId })
    .where(eq(nodeVisits.id, visitId));
};

/**
 * The conversation's held visits, oldest first: keyed step visits still
 * `active` with no Task (`node_visits_conversation_id_idx`).
 */
export const listHeldVisits = async (
  conversationId: UuidV7,
  dbExecutor?: DbExecutor,
): Promise<HeldVisitRef[]> => {
  const rows = await (dbExecutor ?? getDb())
    .select({
      pipelineRunId: nodeVisits.pipelineRunId,
      visitId: nodeVisits.id,
    })
    .from(nodeVisits)
    .where(
      and(
        eq(nodeVisits.conversationId, conversationId),
        eq(nodeVisits.status, "active"),
        isNull(nodeVisits.taskId),
      ),
    )
    .orderBy(asc(nodeVisits.createdAt), asc(nodeVisits.id));
  return rows.map((row) => ({
    pipelineRunId: row.pipelineRunId as UuidV7,
    visitId: row.visitId as UuidV7,
  }));
};
