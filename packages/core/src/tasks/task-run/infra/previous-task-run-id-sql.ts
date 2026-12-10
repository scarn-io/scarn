import { sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { taskRuns, tasks } from "@scarn/core/lib/db/schema";

/**
 * A `task_runs` column of the row in scope, always table-qualified: inside an
 * `INSERT … RETURNING`, Drizzle renders bare column names, which a subquery
 * over `previous_run` would resolve against itself.
 */
const runInScope = (column: PgColumn): SQL =>
  sql`${taskRuns}.${sql.identifier(column.name)}`;

/** Whether the `task_runs` row in scope is its Task's first run: turn 1, attempt 1. */
export const isFirstRunSql: SQL<boolean> = sql<boolean>`(${runInScope(taskRuns.turn)} = 1 and ${runInScope(taskRuns.attempt)} = 1)`;

/**
 * The latest run (by turn, then attempt) of the `tasks.previous_task_id` of
 * the `task_runs` row in scope: the run a rerun's first run follows.
 */
export const rerunPredecessorRunIdSql: SQL<string | null> = sql<string | null>`(
  select previous_run.id
  from ${taskRuns} as previous_run
  join ${tasks} as own_task
    on own_task.previous_task_id = previous_run.task_id
  where own_task.id = ${runInScope(taskRuns.taskId)}
  order by previous_run.turn desc, previous_run.attempt desc
  limit 1
)`;

/**
 * The run before the `task_runs` row in scope: the same Task's latest run
 * before it (by turn, then attempt), or for a Task's first run, the latest
 * run of its `tasks.previous_task_id` (a rerun). Null when there is none.
 */
export const previousTaskRunIdSql: SQL<string | null> = sql<string | null>`(
  case when ${isFirstRunSql} then ${rerunPredecessorRunIdSql} else (
    select previous_run.id
    from ${taskRuns} as previous_run
    where previous_run.task_id = ${runInScope(taskRuns.taskId)}
      and (previous_run.turn, previous_run.attempt)
        < (${runInScope(taskRuns.turn)}, ${runInScope(taskRuns.attempt)})
    order by previous_run.turn desc, previous_run.attempt desc
    limit 1
  ) end
)`;
