import { sql } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { isoUtcText } from "@scarn/core/lib/db/raw-sql";
import { taskRuns } from "@scarn/core/lib/db/schema";
import {
  TASK_RUN_HISTORY_MAX_ROWS,
  type TaskRunHistoryReader,
  type TaskRunHistoryEntry,
} from "../application/task-run-history-reader";
import type { TaskRunStatus } from "../contracts/task-run-terms";
import { previousTaskRunIdSql } from "./previous-task-run-id-sql";

type RawTaskHistoryRow = {
  task_run_id: string;
  previous_task_run_id: string | null;
  status: TaskRunStatus;
  created_at: string;
  depth: number | string;
};

/**
 * One recursive CTE walks each run's previous run (`previousTaskRunIdSql`:
 * the Task's run before it, else the previous Task's last run) back to the
 * first one. The depth bound keeps the walk finite even if the data ever held
 * a cycle. The newest runs win the `TASK_RUN_HISTORY_MAX_ROWS` cap; the result
 * is returned oldest first.
 *
 * The `status` case mirrors `TaskRunEntityBase.status` (timeout wins ties), the
 * same transcription as `pipeline-run-status-subquery.ts`.
 */
export class DrizzleTaskRunHistoryReader implements TaskRunHistoryReader {
  async loadHistory(
    taskRunId: UuidV7,
    now: Date,
    dbExecutor?: DbExecutor,
  ): Promise<TaskRunHistoryEntry[]> {
    const db = dbExecutor ?? getDb();
    const boundNow = sql`${now.toISOString()}::timestamptz`;
    const rows = await db.execute<RawTaskHistoryRow>(sql`
      with recursive chain(task_run_id, depth) as (
        select ${taskRuns.id} as task_run_id, 0 as depth
        from ${taskRuns}
        where ${taskRuns.id} = ${taskRunId}
        union
        select ${previousTaskRunIdSql} as task_run_id, chain.depth + 1 as depth
        from ${taskRuns}
        join chain on chain.task_run_id = ${taskRuns.id}
        where ${previousTaskRunIdSql} is not null
          and chain.depth < ${TASK_RUN_HISTORY_MAX_ROWS}
      )
      select
        ${taskRuns.id} as task_run_id,
        ${previousTaskRunIdSql} as previous_task_run_id,
        case
          when ${taskRuns.status} = 'running'
            and ${taskRuns.executionDeadlineAt} is not null
            and ${taskRuns.executionDeadlineAt} <= ${boundNow}
          then 'timeout'
          when ${taskRuns.status} = 'running'
            and ${taskRuns.leaseExpiresAt} is not null
            and ${taskRuns.leaseExpiresAt} <= ${boundNow}
          then 'abandoned'
          else ${taskRuns.status}::text
        end as status,
        ${isoUtcText(taskRuns.createdAt)} as created_at,
        chain.depth as depth
      from chain
      join ${taskRuns} on ${taskRuns.id} = chain.task_run_id
      order by chain.depth asc
      limit ${TASK_RUN_HISTORY_MAX_ROWS}
    `);

    const runsById = new Map<string, TaskRunHistoryEntry>();
    for (const row of [...rows.rows].reverse()) {
      if (!runsById.has(row.task_run_id)) {
        runsById.set(row.task_run_id, {
          taskRunId: parseUuidV7(row.task_run_id),
          previousTaskRunId:
            row.previous_task_run_id === null
              ? null
              : parseUuidV7(row.previous_task_run_id),
          status: row.status,
          createdAt: new Date(row.created_at),
        });
      }
    }
    return [...runsById.values()];
  }
}
