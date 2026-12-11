import { sql, type SQL } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { pipelineRuns, tasks } from "@scarn/core/lib/db/schema";
import type {
  LockedPrunablePipelineRun,
  PrunablePipelineRun,
} from "@scarn/core/pipeline-executions/pipeline-run-retention/domain/pipeline-run-retention";

/**
 * The pipeline-run retention rule (`pipeline-run-retention.ts`) in SQL, for
 * `DrizzlePipelineRunRepo.listPrunable`, `lockPrunable` and `deleteMany`.
 */

const ended = (run: SQL, endedBefore: Date) => sql`
  ${run}.status in ('succeeded', 'failed', 'cancelled')
  and ${run}.completed_at < ${endedBefore.toISOString()}::timestamptz
`;

/** A Task outside run `run` continues one of its step Tasks. */
const continuedOutside = (run: SQL) => sql`
  exists (
    select 1
    from ${tasks} t
    join ${tasks} p on p.previous_task_id = t.id
    where t.pipeline_run_id = ${run}.id
      and p.pipeline_run_id is distinct from ${run}.id
  )
`;

const uuidList = (ids: readonly UuidV7[]) =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );

type RunRow = {
  id: string;
  project_id: string;
  started_by_slack_thread_id: string | null;
};

const toPrunable = (rows: RunRow[]): PrunablePipelineRun[] =>
  rows.map((row) => ({
    id: parseUuidV7(row.id),
    projectId: parseUuidV7(row.project_id),
    slackThreadId:
      row.started_by_slack_thread_id === null
        ? null
        : parseUuidV7(row.started_by_slack_thread_id),
  }));

/** Up to `limit` runs the rule lets go, oldest `completed_at` first. */
export const selectPrunablePipelineRuns = async (
  endedBefore: Date,
  limit: number,
  db: DbExecutor,
): Promise<PrunablePipelineRun[]> => {
  const rows = await db.execute<RunRow>(sql`
    select r.id, r.project_id, r.started_by_slack_thread_id
    from ${pipelineRuns} r
    where ${ended(sql`r`, endedBefore)}
      and not ${continuedOutside(sql`r`)}
    order by r.completed_at asc, r.id asc
    limit ${limit}
  `);
  return toPrunable(rows.rows);
};

/**
 * Locks those of `ids` that are still ended before `endedBefore`, skipping
 * runs another transaction holds, then locks their step Tasks and drops the
 * runs a Task outside the run continues. With the Tasks locked, no new
 * follow-up can reference them before the delete commits.
 */
export const lockPrunablePipelineRuns = async (
  ids: readonly UuidV7[],
  endedBefore: Date,
  tx: DbExecutor,
): Promise<LockedPrunablePipelineRun[]> => {
  if (ids.length === 0) {
    return [];
  }
  const runs = toPrunable(
    (
      await tx.execute<RunRow>(sql`
        select r.id, r.project_id, r.started_by_slack_thread_id
        from ${pipelineRuns} r
        where r.id in (${uuidList(ids)})
          and ${ended(sql`r`, endedBefore)}
        order by r.id
        for update of r skip locked
      `)
    ).rows,
  );
  if (runs.length === 0) {
    return [];
  }
  const runIds = runs.map((run) => run.id);
  const stepTasks = (
    await tx.execute<{
      id: string;
      pipeline_run_id: string;
      conversation_id: string | null;
    }>(sql`
      select t.id, t.pipeline_run_id, t.conversation_id
      from ${tasks} t
      where t.pipeline_run_id in (${uuidList(runIds)})
      order by t.id
      for update of t
    `)
  ).rows;
  const continued = new Set(
    (
      await tx.execute<{ id: string }>(sql`
        select r.id
        from ${pipelineRuns} r
        where r.id in (${uuidList(runIds)})
          and ${continuedOutside(sql`r`)}
      `)
    ).rows.map((row) => row.id),
  );
  return runs
    .filter((run) => !continued.has(run.id))
    .map((run) => {
      const own = stepTasks.filter((task) => task.pipeline_run_id === run.id);
      return {
        ...run,
        taskIds: own.map((task) => parseUuidV7(task.id)),
        conversationIds: [
          ...new Set(
            own.flatMap((task) =>
              task.conversation_id ? [parseUuidV7(task.conversation_id)] : [],
            ),
          ),
        ],
      };
    });
};
