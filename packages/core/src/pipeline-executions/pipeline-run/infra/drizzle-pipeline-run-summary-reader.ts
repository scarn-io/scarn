import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gt,
  inArray,
  isNull,
  not,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  automations,
  laneGroups,
  lanes,
  nodeVisitQuestions,
  nodeVisits,
  pipelineRuns,
  taskRuns,
  tasks,
  workItems,
} from "@scarn/core/lib/db/schema";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import { identityUsers } from "@scarn/core/organizations/organization/infra/identity-org-read-model";
import { effectiveTaskRunStatus } from "@scarn/core/tasks/task-run/domain/task-run-entity";
import { openVisitStatuses } from "../application/pipeline-run-display-status";
import type {
  PipelineRunListFilter,
  PipelineRunListPageQuery,
  PipelineRunListRecord,
  PipelineRunSummaryError,
  PipelineRunSummaryReader,
  PipelineRunSummaryRecord,
  PipelineRunSummaryVisit,
  PipelineRunVersion,
} from "../application/pipeline-run-summary-reader";
import { readStoredPipelineRunError } from "../contracts/pipeline-run-state-stored";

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

/**
 * The runs `readStoredPipelineRunError` reads: no error, or an object with a
 * string `message`. The repo skips the others, so the list leaves them out.
 */
const hasReadableRunError: SQL = sql`(${pipelineRuns.errorJson} is null
  or jsonb_typeof(${pipelineRuns.errorJson}) = 'null'
  or (jsonb_typeof(${pipelineRuns.errorJson}) = 'object'
    and jsonb_typeof(${pipelineRuns.errorJson} -> 'message') = 'string'))`;

const errorOf = (row: {
  hasError: boolean;
  errorName: string;
  errorMessage: string;
}): PipelineRunSummaryError | null =>
  row.hasError ? { name: row.errorName, message: row.errorMessage } : null;

const nullableId = (id: string | null): UuidV7 | null =>
  id === null ? null : parseUuidV7(id);

/** `effectiveTaskRunStatus` of the `task_runs` row aliased `tr`, at `now`. */
const effectiveTaskRunStatusSql = (now: SQL): SQL => sql`(case
  when tr.status = 'running' and tr.execution_deadline_at <= ${now} then 'timeout'
  when tr.status = 'running' and tr.lease_expires_at <= ${now} then 'abandoned'
  else tr.status::text end)`;

/** The latest run of a visit's Task, for a lateral join on `node_visits`. */
const latestTaskRunOfVisit = (db: DbExecutor) =>
  db
    .select({
      status: taskRuns.status,
      leaseExpiresAt: taskRuns.leaseExpiresAt,
      executionDeadlineAt: taskRuns.executionDeadlineAt,
    })
    .from(taskRuns)
    .where(eq(taskRuns.taskId, nodeVisits.taskId))
    .orderBy(desc(taskRuns.turn), desc(taskRuns.attempt))
    .limit(1)
    .as("latest_run");

const runColumns = {
  id: pipelineRuns.id,
  projectId: pipelineRuns.projectId,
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
  startedBySlackThreadId: pipelineRuns.startedBySlackThreadId,
  cancelledByUserId: pipelineRuns.cancelledByUserId,
  startedAt: pipelineRuns.startedAt,
  completedAt: pipelineRuns.completedAt,
  createdAt: pipelineRuns.createdAt,
  updatedAt: pipelineRuns.updatedAt,
};

type RunRow = Pick<
  typeof pipelineRuns.$inferSelect,
  | "id"
  | "projectId"
  | "workItemId"
  | "pipelineGraphId"
  | "pipelineGraphVersionId"
  | "status"
  | "endNodeId"
  | "triggeredByUserId"
  | "startedByAutomationId"
  | "startedBySlackThreadId"
  | "cancelledByUserId"
  | "startedAt"
  | "completedAt"
  | "createdAt"
  | "updatedAt"
> & { hasError: boolean; errorName: string; errorMessage: string };

const toRecord = (
  row: RunRow,
  visits: PipelineRunSummaryVisit[],
): PipelineRunSummaryRecord => ({
  id: parseUuidV7(row.id),
  projectId: parseUuidV7(row.projectId),
  workItemId: row.workItemId === null ? null : parseUuidV7(row.workItemId),
  pipelineGraphId: parseUuidV7(row.pipelineGraphId),
  pipelineGraphVersionId: parseUuidV7(row.pipelineGraphVersionId),
  status: row.status,
  endNodeId: row.endNodeId,
  error: errorOf(row),
  triggeredByUserId: nullableId(row.triggeredByUserId),
  startedByAutomationId: nullableId(row.startedByAutomationId),
  startedBySlackThreadId: nullableId(row.startedBySlackThreadId),
  cancelledByUserId: nullableId(row.cancelledByUserId),
  startedAt: row.startedAt,
  completedAt: row.completedAt,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
  visits,
});

/**
 * Batches read a run's own columns and its visits, each joined to its Task's
 * latest run (by `turn`, then `attempt`, as the run history orders them) for the
 * liveness overlay. Pages filter, order and count in SQL; the display-status
 * filter classifies `active` runs with `hasRunningOpenStep`, the SQL form of
 * `deriveDisplayStatus` over `effectiveTaskRunStatus`.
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
    const [runRows, visitsByRunId] = await Promise.all([
      db
        .select(runColumns)
        .from(pipelineRuns)
        .where(inArray(pipelineRuns.id, runIds)),
      this.loadVisits(runIds, db),
    ]);
    return new Map(
      runRows.map((row) => {
        const record = toRecord(row, visitsByRunId.get(row.id) ?? []);
        return [record.id, record] as const;
      }),
    );
  }

  async listPage(
    query: PipelineRunListPageQuery,
    dbExecutor?: DbExecutor,
  ): Promise<{ records: PipelineRunListRecord[]; total: number }> {
    const db = dbExecutor ?? getDb();
    const where = this.matching(query, db);
    const order = query.sort === "oldest" ? asc : desc;
    const [rows, total] = await Promise.all([
      db
        .select({ ...runColumns, errorJson: pipelineRuns.errorJson })
        .from(pipelineRuns)
        .where(where)
        .orderBy(order(pipelineRuns.createdAt), order(pipelineRuns.id))
        .limit(query.limit)
        .offset(query.offset),
      this.countWhere(where, db),
    ]);
    const visitsByRunId = await this.loadVisits(
      rows.map((row) => row.id),
      db,
    );
    const records = rows.flatMap((row) => {
      const storedError = readStoredPipelineRunError(row.errorJson);
      return storedError.success
        ? [
            {
              ...toRecord(row, visitsByRunId.get(row.id) ?? []),
              storedError: storedError.value,
            },
          ]
        : [];
    });
    return { records, total };
  }

  async count(
    filter: PipelineRunListFilter,
    dbExecutor?: DbExecutor,
  ): Promise<number> {
    const db = dbExecutor ?? getDb();
    return await this.countWhere(this.matching(filter, db), db);
  }

  private async countWhere(where: SQL | undefined, db: DbExecutor) {
    const [row] = await db
      .select({ total: count() })
      .from(pipelineRuns)
      .where(where);
    return row?.total ?? 0;
  }

  private matching(
    filter: PipelineRunListFilter,
    db: DbExecutor,
  ): SQL | undefined {
    return and(
      eq(pipelineRuns.projectId, filter.projectId),
      filter.pipelineGraphId
        ? eq(pipelineRuns.pipelineGraphId, filter.pipelineGraphId)
        : undefined,
      filter.workItemId
        ? eq(pipelineRuns.workItemId, filter.workItemId)
        : undefined,
      filter.status === undefined
        ? undefined
        : filter.status === "running"
          ? and(eq(pipelineRuns.status, "active"), this.hasRunningOpenStep(db))
          : filter.status === "queued"
            ? and(
                eq(pipelineRuns.status, "active"),
                not(this.hasRunningOpenStep(db)),
              )
            : eq(pipelineRuns.status, filter.status),
      hasReadableRunError,
    );
  }

  /** Some open step visit's latest Task run is running and live now. */
  private hasRunningOpenStep(db: DbExecutor): SQL {
    const now = this.timeProvider.now();
    const latestRun = latestTaskRunOfVisit(db);
    return exists(
      db
        .select({ one: sql`1` })
        .from(nodeVisits)
        .innerJoinLateral(latestRun, sql`true`)
        .where(
          and(
            eq(nodeVisits.pipelineRunId, pipelineRuns.id),
            eq(nodeVisits.nodeKind, "step"),
            inArray(nodeVisits.status, [...openVisitStatuses]),
            eq(latestRun.status, "running"),
            or(
              isNull(latestRun.executionDeadlineAt),
              gt(latestRun.executionDeadlineAt, now),
            ),
            or(
              isNull(latestRun.leaseExpiresAt),
              gt(latestRun.leaseExpiresAt, now),
            ),
          ),
        ),
    );
  }

  async loadVersion(
    pipelineRunId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<PipelineRunVersion | null> {
    const db = dbExecutor ?? getDb();
    const now = sql`${this.timeProvider.now().toISOString()}::timestamptz`;
    const rows = await db.execute<{ project_id: string; digest: string }>(sql`
      select r.project_id, md5(concat_ws('|',
        r::text,
        coalesce((select w.title from ${workItems} w
          where w.id = r.work_item_id), ''),
        coalesce((select u.username from ${identityUsers} u
          where u.id = r.triggered_by_user_id), ''),
        coalesce((select a.key || ':' || coalesce(a.title, '') from ${automations} a
          where a.id = r.started_by_automation_id), ''),
        coalesce((select string_agg(v::text || ':' || coalesce(t.conversation_id::text, ''),
            ',' order by v.id)
          from ${nodeVisits} v left join ${tasks} t on t.id = v.task_id
          where v.pipeline_run_id = r.id), ''),
        coalesce((select string_agg(g::text, ',' order by g.id)
          from ${laneGroups} g where g.pipeline_run_id = r.id), ''),
        coalesce((select string_agg(l::text, ',' order by l.id)
          from ${lanes} l join ${laneGroups} g on g.id = l.lane_group_id
          where g.pipeline_run_id = r.id), ''),
        coalesce((select string_agg(row(tr.id, tr.turn, tr.attempt,
              ${effectiveTaskRunStatusSql(now)}, tr.started_at, tr.completed_at,
              tr.work_branch, tr.session_restored)::text,
            ',' order by tr.id)
          from ${taskRuns} tr join ${nodeVisits} v on v.task_id = tr.task_id
          where v.pipeline_run_id = r.id), ''),
        coalesce((select string_agg(q::text, ',' order by q.id)
          from ${nodeVisitQuestions} q where q.pipeline_run_id = r.id), '')
      )) as digest
      from ${pipelineRuns} r
      where r.id = ${pipelineRunId}::uuid
    `);
    const [row] = rows.rows;
    return row
      ? { projectId: parseUuidV7(row.project_id), digest: row.digest }
      : null;
  }

  private async loadVisits(
    runIds: readonly string[],
    db: DbExecutor,
  ): Promise<Map<string, PipelineRunSummaryVisit[]>> {
    const visitsByRunId = new Map<string, PipelineRunSummaryVisit[]>();
    if (runIds.length === 0) {
      return visitsByRunId;
    }
    const latestRun = latestTaskRunOfVisit(db);
    const visitRows = await db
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
      .where(inArray(nodeVisits.pipelineRunId, [...runIds]))
      .orderBy(asc(nodeVisits.createdAt), asc(nodeVisits.id));
    const evaluatedAt = this.timeProvider.now();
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
    return visitsByRunId;
  }
}
