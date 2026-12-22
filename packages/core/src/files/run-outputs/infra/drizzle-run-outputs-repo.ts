import { sql, type SQL } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  nodeVisits,
  pipelineGraphs,
  pipelineRuns,
  taskArtifactBundles,
  taskArtifacts,
  taskRuns,
  tasks,
} from "@scarn/core/lib/db/schema";
import type { ArtifactKind } from "@scarn/core/tasks/task-artifact/contracts/task-artifact-contracts";
import { escapeLikePattern } from "../../project-file/infra/drizzle-project-folder-listing";
import type {
  RunOutputsCursor,
  RunOutputsEntry,
  RunOutputsLevel,
  RunOutputsPage,
  RunOutputsRepo,
  RunOutputsSort,
} from "../application/run-outputs-repo";
import {
  OTHER_RUNS_FOLDER_NAME,
  RUN_SHORT_ID_LENGTH,
  UNNAMED_TASK_FOLDER_NAME,
  runOutputsFolderPrefix,
} from "../domain/run-output";

/**
 * One level of `/runs` in a single query. Every level groups the project's
 * non-deleted artifacts, joined through their Task run and step visit to the
 * pipeline run and pipeline, into the level's entries, each with the newest
 * `created_at` beneath it. Display names, including the duplicate-name
 * suffixes, are computed here so sorting and cursors follow them.
 */

type EntryType = RunOutputsEntry["type"];

type LevelRow = {
  entry_type: EntryType;
  rank: number;
  name: string;
  updated_at: Date | string;
  id: string;
  output_count: number | string;
  extra: Record<string, unknown> | null;
};

const toDate = (value: Date | string): Date =>
  value instanceof Date ? value : new Date(value);

const outputs = (projectId: UuidV7): SQL => sql`
  select
    a.id,
    a.task_run_id,
    a.relative_store_path,
    a.created_at,
    a.store_ref is not null as stored,
    a.size_bytes,
    a.content_type,
    a.kind,
    a.bundle_id,
    tr.task_id,
    coalesce(tr.started_at, tr.created_at) as run_started_at,
    nv.pipeline_run_id,
    nv.node_id,
    pr.pipeline_graph_id,
    coalesce(pr.started_at, pr.created_at) as pipeline_run_started_at
  from ${taskArtifacts} a
  join ${taskRuns} tr on tr.id = a.task_run_id
  left join ${nodeVisits} nv on nv.task_id = tr.task_id
  left join ${pipelineRuns} pr on pr.id = nv.pipeline_run_id
  where a.project_id = ${projectId}
    and a.deleted_at is null
`;

const runFolderName = (startedAt: SQL, id: SQL): SQL =>
  sql`to_char(${startedAt} at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' · ' || right(${id}::text, ${RUN_SHORT_ID_LENGTH})`;

const newest = sql`date_trunc('milliseconds', max(o.created_at))`;

const rootLevel = (): SQL => sql`
  select
    'pipeline' as entry_type,
    0 as rank,
    case when count(*) over (partition by pg.name) > 1
      then pg.name || ' (' || pg.key || ')'
      else pg.name
    end as name,
    p.updated_at,
    pg.id::text as id,
    p.output_count,
    jsonb_build_object('key', pg.key) as extra
  from (
    select o.pipeline_graph_id, ${newest} as updated_at, count(*)::int as output_count
    from outs o
    where o.pipeline_graph_id is not null
    group by o.pipeline_graph_id
  ) p
  join ${pipelineGraphs} pg on pg.id = p.pipeline_graph_id
  union all
  select
    'other', 1, ${OTHER_RUNS_FOLDER_NAME}::text, ${newest}, 'other', count(*)::int, null
  from outs o
  where o.pipeline_run_id is null
  having count(*) > 0
`;

const pipelineLevel = (pipelineGraphId: UuidV7): SQL => sql`
  select
    'pipelineRun' as entry_type,
    0 as rank,
    ${runFolderName(sql`r.started_at`, sql`r.id`)} as name,
    r.updated_at,
    r.id::text as id,
    r.output_count,
    jsonb_build_object('startedAt', r.started_at) as extra
  from (
    select
      o.pipeline_run_id as id,
      min(o.pipeline_run_started_at) as started_at,
      ${newest} as updated_at,
      count(*)::int as output_count
    from outs o
    where o.pipeline_graph_id = ${pipelineGraphId}
    group by o.pipeline_run_id
  ) r
`;

const pipelineRunLevel = (
  pipelineGraphId: UuidV7,
  pipelineRunId: UuidV7,
): SQL => sql`
  select
    'step' as entry_type,
    0 as rank,
    o.node_id as name,
    ${newest} as updated_at,
    o.node_id as id,
    count(*)::int as output_count,
    null::jsonb as extra
  from outs o
  where o.pipeline_graph_id = ${pipelineGraphId}
    and o.pipeline_run_id = ${pipelineRunId}
  group by o.node_id
`;

const otherLevel = (): SQL => sql`
  select
    'task' as entry_type,
    0 as rank,
    case when count(*) over (partition by t.display_name) > 1
      then t.display_name || ' (' || right(t.task_id::text, ${RUN_SHORT_ID_LENGTH}) || ')'
      else t.display_name
    end as name,
    t.updated_at,
    t.task_id::text as id,
    t.output_count,
    null::jsonb as extra
  from (
    select
      o.task_id,
      coalesce(nullif(tk.name, ''), ${UNNAMED_TASK_FOLDER_NAME}::text) as display_name,
      ${newest} as updated_at,
      count(*)::int as output_count
    from outs o
    join ${tasks} tk on tk.id = o.task_id
    where o.pipeline_run_id is null
    group by o.task_id, tk.name
  ) t
`;

const otherTaskLevel = (taskId: UuidV7): SQL => sql`
  select
    'taskRun' as entry_type,
    0 as rank,
    ${runFolderName(sql`r.started_at`, sql`r.task_run_id`)} as name,
    r.updated_at,
    r.task_run_id::text as id,
    r.output_count,
    jsonb_build_object('startedAt', r.started_at) as extra
  from (
    select
      o.task_run_id,
      min(o.run_started_at) as started_at,
      ${newest} as updated_at,
      count(*)::int as output_count
    from outs o
    where o.pipeline_run_id is null
      and o.task_id = ${taskId}
    group by o.task_run_id
  ) r
`;

/** The outputs under `folder` of the outputs `scope` keeps. */
const outputsLevel = (scope: SQL, folder: string): SQL => {
  const prefix = runOutputsFolderPrefix(folder);
  return sql`
    with scoped as (
      select o.*, substr(o.relative_store_path, ${prefix.length + 1}) as rest
      from outs o
      where ${scope}
        and o.relative_store_path like ${`${escapeLikePattern(prefix)}%`}
    )
    select
      'folder' as entry_type,
      0 as rank,
      split_part(s.rest, '/', 1) as name,
      date_trunc('milliseconds', max(s.created_at)) as updated_at,
      split_part(s.rest, '/', 1) as id,
      count(*)::int as output_count,
      jsonb_build_object('path', ${`/${prefix}`}::text || split_part(s.rest, '/', 1)) as extra
    from scoped s
    where strpos(s.rest, '/') > 0
    group by split_part(s.rest, '/', 1)
    union all
    select
      'output',
      1,
      s.rest,
      date_trunc('milliseconds', s.created_at),
      s.id::text,
      1,
      jsonb_build_object(
        'taskRunId', s.task_run_id,
        'relativeStorePath', s.relative_store_path,
        'sizeBytes', s.size_bytes,
        'contentType', s.content_type,
        'kind', s.kind,
        'stored', s.stored,
        'bundleId', s.bundle_id,
        'bundleName', b.name
      )
    from scoped s
    left join ${taskArtifactBundles} b on b.id = s.bundle_id
    where strpos(s.rest, '/') = 0
  `;
};

const levelQuery = (level: RunOutputsLevel): SQL => {
  switch (level.kind) {
    case "root":
      return rootLevel();
    case "pipeline":
      return pipelineLevel(level.pipelineGraphId);
    case "pipelineRun":
      return pipelineRunLevel(level.pipelineGraphId, level.pipelineRunId);
    case "step":
      return outputsLevel(
        sql`o.pipeline_graph_id = ${level.pipelineGraphId}
          and o.pipeline_run_id = ${level.pipelineRunId}
          and o.node_id = ${level.nodeKey}`,
        level.folder,
      );
    case "other":
      return otherLevel();
    case "otherTask":
      return otherTaskLevel(level.taskId);
    case "otherRun":
      return outputsLevel(
        sql`o.pipeline_run_id is null
          and o.task_id = ${level.taskId}
          and o.task_run_id = ${level.taskRunId}`,
        level.folder,
      );
  }
};

const cursorCondition = (
  after: RunOutputsCursor | undefined,
  sort: RunOutputsSort,
): SQL => {
  if (after === undefined) {
    return sql`true`;
  }
  const name = sql`g.name collate "C"`;
  const afterName = sql`${after.name}::text collate "C"`;
  const afterId = sql`${after.id}::text collate "C"`;
  const byName = sql`(${name} > ${afterName} or (${name} = ${afterName} and g.id collate "C" > ${afterId}))`;
  if (sort === "name") {
    return sql`(g.rank > ${after.rank} or (g.rank = ${after.rank} and ${byName}))`;
  }
  const afterUpdatedAt = sql`${after.updatedAt.toISOString()}::timestamptz`;
  return sql`(g.rank > ${after.rank} or (g.rank = ${after.rank} and (g.updated_at < ${afterUpdatedAt} or (g.updated_at = ${afterUpdatedAt} and ${byName}))))`;
};

const stringOf = (extra: LevelRow["extra"], key: string): string => {
  const value = extra?.[key];
  return typeof value === "string" ? value : "";
};

const nullableNumberOf = (
  extra: LevelRow["extra"],
  key: string,
): number | null => {
  const value = extra?.[key];
  return value === null || value === undefined ? null : Number(value);
};

const rowToEntry = (row: LevelRow): RunOutputsEntry => {
  const stats = {
    name: row.name,
    updatedAt: toDate(row.updated_at),
    outputCount: Number(row.output_count),
  };
  const { extra } = row;
  switch (row.entry_type) {
    case "pipeline":
      return {
        type: "pipeline",
        ...stats,
        pipelineGraphId: parseUuidV7(row.id),
        key: stringOf(extra, "key"),
      };
    case "other":
      return { type: "other", ...stats };
    case "pipelineRun":
      return {
        type: "pipelineRun",
        ...stats,
        pipelineRunId: parseUuidV7(row.id),
        startedAt: new Date(stringOf(extra, "startedAt")),
      };
    case "step":
      return { type: "step", ...stats, nodeKey: row.id };
    case "task":
      return { type: "task", ...stats, taskId: parseUuidV7(row.id) };
    case "taskRun":
      return {
        type: "taskRun",
        ...stats,
        taskRunId: parseUuidV7(row.id),
        startedAt: new Date(stringOf(extra, "startedAt")),
      };
    case "folder":
      return { type: "folder", ...stats, path: stringOf(extra, "path") };
    case "output": {
      const bundleId = extra?.["bundleId"];
      return {
        type: "output",
        name: row.name,
        artifactId: parseUuidV7(row.id),
        taskRunId: parseUuidV7(stringOf(extra, "taskRunId")),
        relativeStorePath: stringOf(extra, "relativeStorePath"),
        sizeBytes: nullableNumberOf(extra, "sizeBytes"),
        contentType: (extra?.["contentType"] as string | null) ?? null,
        kind: stringOf(extra, "kind") as ArtifactKind,
        createdAt: toDate(row.updated_at),
        stored: extra?.["stored"] === true,
        bundle:
          typeof bundleId === "string"
            ? {
                id: parseUuidV7(bundleId),
                name: stringOf(extra, "bundleName"),
              }
            : null,
      };
    }
  }
};

export class DrizzleRunOutputsRepo implements RunOutputsRepo {
  async listLevel(
    projectId: UuidV7,
    level: RunOutputsLevel,
    options: {
      after?: RunOutputsCursor | undefined;
      limit: number;
      sort: RunOutputsSort;
    },
    dbExecutor?: DbExecutor,
  ): Promise<RunOutputsPage> {
    const db = dbExecutor ?? getDb();
    const { after, limit, sort } = options;
    const order =
      sort === "name"
        ? sql`g.rank, g.name collate "C", g.id collate "C"`
        : sql`g.rank, g.updated_at desc, g.name collate "C", g.id collate "C"`;
    const result = await db.execute<LevelRow>(sql`
      with outs as (${outputs(projectId)})
      select g.*
      from (${levelQuery(level)}) g
      where ${cursorCondition(after, sort)}
      order by ${order}
      limit ${limit + 1}
    `);
    const rows = result.rows.slice(0, limit);
    const last = rows.at(-1);
    return {
      entries: rows.map(rowToEntry),
      nextAfter:
        result.rows.length > limit && last
          ? {
              rank: last.rank,
              name: last.name,
              updatedAt: toDate(last.updated_at),
              id: last.id,
            }
          : null,
    };
  }
}
