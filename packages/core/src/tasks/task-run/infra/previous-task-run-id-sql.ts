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

/**
 * The highest-numbered run of the `tasks.previous_task_id` of the
 * `task_runs` row in scope: the run a rerun's first run follows.
 */
export const rerunPredecessorRunIdSql: SQL<string | null> = sql<string | null>`(
  select previous_run.id
  from ${taskRuns} as previous_run
  join ${tasks} as own_task
    on own_task.previous_task_id = previous_run.task_id
  where own_task.id = ${runInScope(taskRuns.taskId)}
  order by previous_run.number desc
  limit 1
)`;

/**
 * The run before the `task_runs` row in scope: the same Task's run
 * `number - 1`, or for a Task's first run, the highest-numbered run of its
 * `tasks.previous_task_id` (a rerun). Null when there is none.
 */
export const previousTaskRunIdSql: SQL<string | null> = sql<string | null>`(
  case when ${runInScope(taskRuns.number)} = 1 then ${rerunPredecessorRunIdSql} else (
    select previous_run.id
    from ${taskRuns} as previous_run
    where previous_run.task_id = ${runInScope(taskRuns.taskId)}
      and previous_run.number = ${runInScope(taskRuns.number)} - 1
  ) end
)`;
