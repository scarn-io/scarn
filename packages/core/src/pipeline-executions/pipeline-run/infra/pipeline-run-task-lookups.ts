import { and, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  nodeVisits,
  pipelineRuns,
  taskRuns,
  tasks,
} from "@scarn/core/lib/db/schema";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type {
  ConversationVisitRef,
  VisitThreadAnchor,
} from "../application/pipeline-run-repo";

/** The run whose step visit owns `taskId`, with whoever started that run; null for a standalone Task. */
export const findRunStarterByTaskId = async (
  taskId: UuidV7,
  dbExecutor?: DbExecutor,
): Promise<{
  pipelineRunId: UuidV7;
  startedByUserId: UuidV7 | null;
} | null> => {
  const [row] = await (dbExecutor ?? getDb())
    .select({
      pipelineRunId: nodeVisits.pipelineRunId,
      startedByUserId: pipelineRuns.triggeredByUserId,
    })
    .from(nodeVisits)
    .innerJoin(pipelineRuns, eq(pipelineRuns.id, nodeVisits.pipelineRunId))
    .where(eq(nodeVisits.taskId, taskId))
    .limit(1);
  return row
    ? {
        pipelineRunId: row.pipelineRunId as UuidV7,
        startedByUserId: row.startedByUserId as UuidV7 | null,
      }
    : null;
};

/**
 * The run's project and its visit `visitId` with the latest run of the
 * visit's Task, in one query; null when the run doesn't exist.
 */
export const findVisitThreadAnchor = async (
  pipelineRunId: UuidV7,
  visitId: UuidV7,
  dbExecutor?: DbExecutor,
): Promise<VisitThreadAnchor | null> => {
  const [row] = await (dbExecutor ?? getDb())
    .select({
      projectId: pipelineRuns.projectId,
      visitId: nodeVisits.id,
      nodeId: nodeVisits.nodeId,
      latestTaskRunId: sql<string | null>`(
        select ${taskRuns.id} from ${taskRuns}
        where ${taskRuns.taskId} = ${nodeVisits.taskId}
        order by ${taskRuns.turn} desc, ${taskRuns.attempt} desc
        limit 1
      )`,
    })
    .from(pipelineRuns)
    .leftJoin(
      nodeVisits,
      and(
        eq(nodeVisits.pipelineRunId, pipelineRuns.id),
        eq(nodeVisits.id, visitId),
      ),
    )
    .where(eq(pipelineRuns.id, pipelineRunId))
    .limit(1);
  if (!row) {
    return null;
  }
  return {
    projectId: row.projectId as UuidV7,
    visit:
      row.visitId === null || row.nodeId === null
        ? null
        : {
            id: row.visitId as UuidV7,
            nodeId: row.nodeId,
            latestTaskRunId: row.latestTaskRunId as UuidV7 | null,
          },
  };
};

/** The step visit of the latest Task in `conversationId` (`tasks.conversation_id`). */
export const findVisitByConversationId = async (
  conversationId: UuidV7,
  dbExecutor?: DbExecutor,
): Promise<ConversationVisitRef | null> => {
  const [row] = await (dbExecutor ?? getDb())
    .select({
      pipelineRunId: nodeVisits.pipelineRunId,
      visitId: nodeVisits.id,
      nodeId: nodeVisits.nodeId,
      pipelineGraphVersionId: pipelineRuns.pipelineGraphVersionId,
    })
    .from(tasks)
    .innerJoin(nodeVisits, eq(nodeVisits.taskId, tasks.id))
    .innerJoin(pipelineRuns, eq(pipelineRuns.id, nodeVisits.pipelineRunId))
    .where(eq(tasks.conversationId, conversationId))
    .orderBy(desc(tasks.createdAt), desc(tasks.id))
    .limit(1);
  return row
    ? {
        pipelineRunId: row.pipelineRunId as UuidV7,
        visitId: row.visitId as UuidV7,
        nodeId: row.nodeId,
        pipelineGraphVersionId: row.pipelineGraphVersionId as UuidV7,
      }
    : null;
};
