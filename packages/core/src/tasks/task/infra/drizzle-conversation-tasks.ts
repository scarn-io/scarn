import { asc, eq, isNotNull, sql } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { nodeVisits, tasks } from "@scarn/core/lib/db/schema";
import type { ConversationTaskRecord } from "../application/task-repo";
import { effectiveTaskStatusSql } from "./task-effective-status-sql";

/**
 * The Tasks in a conversation, oldest first, each with its effective status,
 * whether it has a result schema and the step visit that created it.
 */
export const loadConversationTasks = async (
  db: DbExecutor,
  conversationId: UuidV7,
): Promise<ConversationTaskRecord[]> => {
  const rows = await db
    .select({
      id: tasks.id,
      status: effectiveTaskStatusSql(),
      name: tasks.name,
      maxTurns: tasks.maxTurns,
      hasResultSchema: sql<boolean>`${isNotNull(tasks.resultSchemaJson)}`,
      visitId: nodeVisits.id,
      createdAt: tasks.createdAt,
    })
    .from(tasks)
    .leftJoin(nodeVisits, eq(nodeVisits.taskId, tasks.id))
    .where(eq(tasks.conversationId, conversationId))
    .orderBy(asc(tasks.createdAt), asc(tasks.id));
  return rows.map((row) => ({
    ...row,
    id: parseUuidV7(row.id),
    visitId: row.visitId === null ? null : parseUuidV7(row.visitId),
  }));
};
