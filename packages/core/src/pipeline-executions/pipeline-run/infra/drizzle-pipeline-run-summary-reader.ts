import { asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { nodeVisits, pipelineRuns, taskRuns } from "@scarn/core/lib/db/schema";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import { effectiveTaskRunStatus } from "@scarn/core/tasks/task-run/domain/task-run-entity";
import type {
  PipelineRunSummaryError,
  PipelineRunSummaryReader,
  PipelineRunSummaryRecord,
  PipelineRunSummaryVisit,
} from "../application/pipeline-run-summary-reader";

/**
 * An `error_json` object's string `field`, else "". Reads two keys of the
 * stored error rather than the whole document; the error's stored shape
 * (`{ name, message, cause? }`) is unchanged.
 */
const errorField = (
  column: AnyPgColumn,
  field: "name" | "message",
): SQL<string> =>
  sql<string>`(case when jsonb_typeof(${column} -> ${field}) = 'string'
    then ${column} ->> ${field} else '' end)`;

const isErrorObject = (column: AnyPgColumn): SQL<boolean> =>
  sql<boolean>`coalesce(jsonb_typeof(${column}) = 'object', false)`;

const errorOf = (row: {
  hasError: boolean;
  errorName: string;
  errorMessage: string;
}): PipelineRunSummaryError | null =>
  row.hasError ? { name: row.errorName, message: row.errorMessage } : null;

/**
 * Two queries per batch: the runs' own columns, and their visits each joined
 * to its Task's latest run (`task_runs.number`, as the run history orders
 * them) for the liveness overlay.
 */
export class DrizzlePipelineRunSummaryReader implements PipelineRunSummaryReader {
  constructor(private readonly timeProvider: TimeProvider) {}

  async loadMany(
    pipelineRunIds: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<Map<UuidV7, PipelineRunSummaryRecord>> {
    if (pipelineRunIds.length === 0) {
      return new Map();
    }
    const db = dbExecutor ?? getDb();
    const runIds = [...pipelineRunIds];
    const latestRun = db
      .select({
        status: taskRuns.status,
        leaseExpiresAt: taskRuns.leaseExpiresAt,
        executionDeadlineAt: taskRuns.executionDeadlineAt,
      })
      .from(taskRuns)
      .where(eq(taskRuns.taskId, nodeVisits.taskId))
      .orderBy(desc(taskRuns.number))
      .limit(1)
      .as("latest_run");
    const [runRows, visitRows] = await Promise.all([
      db
        .select({
          id: pipelineRuns.id,
          workItemId: pipelineRuns.workItemId,
          pipelineGraphId: pipelineRuns.pipelineGraphId,
          pipelineGraphVersionId: pipelineRuns.pipelineGraphVersionId,
          status: pipelineRuns.status,
          endNodeId: pipelineRuns.endNodeId,
          hasError: isErrorObject(pipelineRuns.errorJson),
          errorName: errorField(pipelineRuns.errorJson, "name"),
          errorMessage: errorField(pipelineRuns.errorJson, "message"),
          triggeredByUserId: pipelineRuns.triggeredByUserId,
          startedByAutomationId: pipelineRuns.startedByAutomationId,
          createdAt: pipelineRuns.createdAt,
          updatedAt: pipelineRuns.updatedAt,
        })
        .from(pipelineRuns)
        .where(inArray(pipelineRuns.id, runIds)),
      db
        .select({
          id: nodeVisits.id,
          pipelineRunId: nodeVisits.pipelineRunId,
          nodeId: nodeVisits.nodeId,
          nodeKind: nodeVisits.nodeKind,
          status: nodeVisits.status,
          hasError: isErrorObject(nodeVisits.errorJson),
          errorName: errorField(nodeVisits.errorJson, "name"),
          errorMessage: errorField(nodeVisits.errorJson, "message"),
          latestRunStatus: latestRun.status,
          leaseExpiresAt: latestRun.leaseExpiresAt,
          executionDeadlineAt: latestRun.executionDeadlineAt,
        })
        .from(nodeVisits)
        .leftJoinLateral(latestRun, sql`true`)
        .where(inArray(nodeVisits.pipelineRunId, runIds))
        .orderBy(asc(nodeVisits.createdAt), asc(nodeVisits.id)),
    ]);
    const evaluatedAt = this.timeProvider.now();
    const visitsByRunId = new Map<string, PipelineRunSummaryVisit[]>();
    for (const row of visitRows) {
      const visits = visitsByRunId.get(row.pipelineRunId) ?? [];
      visits.push({
        id: parseUuidV7(row.id),
        nodeId: row.nodeId,
        nodeKind: row.nodeKind,
        status: row.status,
        error: errorOf(row),
        latestTaskRunStatus:
          row.latestRunStatus === null
            ? null
            : effectiveTaskRunStatus(
                {
                  status: row.latestRunStatus,
                  leaseExpiresAt: row.leaseExpiresAt,
                  executionDeadlineAt: row.executionDeadlineAt,
                },
                evaluatedAt,
              ),
      });
      visitsByRunId.set(row.pipelineRunId, visits);
    }
    return new Map(
      runRows.map((row) => {
        const id = parseUuidV7(row.id);
        const record: PipelineRunSummaryRecord = {
          id,
          workItemId: parseUuidV7(row.workItemId),
          pipelineGraphId: parseUuidV7(row.pipelineGraphId),
          pipelineGraphVersionId: parseUuidV7(row.pipelineGraphVersionId),
          status: row.status,
          endNodeId: row.endNodeId,
          error: errorOf(row),
          triggeredByUserId:
            row.triggeredByUserId === null
              ? null
              : parseUuidV7(row.triggeredByUserId),
          startedByAutomationId:
            row.startedByAutomationId === null
              ? null
              : parseUuidV7(row.startedByAutomationId),
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
          visits: visitsByRunId.get(row.id) ?? [],
        };
        return [id, record] as const;
      }),
    );
  }
}
