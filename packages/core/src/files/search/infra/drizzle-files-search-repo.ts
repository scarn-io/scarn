import { asc, and, eq, gt, sql, type SQL } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  nodeVisits,
  pipelineGraphs,
  pipelineRuns,
  projectFileContents,
  projectFiles,
  taskArtifactBundles,
  taskArtifacts,
  taskRuns,
  tasks,
} from "@scarn/core/lib/db/schema";
import type { ArtifactKind } from "@scarn/core/tasks/task-artifact/contracts/task-artifact-contracts";
import { projectFileRowToEntity } from "../../project-file/infra/drizzle-project-file-repo";
import { escapeLikePattern } from "../../project-file/infra/drizzle-project-folder-listing";
import type { ProjectFileEntity } from "../../project-file/domain/project-file";
import {
  RUN_SHORT_ID_LENGTH,
  UNNAMED_TASK_FOLDER_NAME,
} from "../../run-outputs/domain/run-output";
import type {
  ContentSearchHit,
  FilesSearchRepo,
  RunOutputSearchHit,
} from "../application/files-search-repo";
import { tidySnippet } from "../domain/file-content";

/**
 * Path search with `ILIKE '%q%'`, which the trigram indexes on
 * `project_files.path` and `task_artifacts.relative_store_path` serve.
 * Content search matches `project_file_contents.search` (GIN) and takes
 * its snippet from `ts_headline`.
 */

type RunOutputRow = {
  id: string;
  task_run_id: string;
  relative_store_path: string;
  created_at: Date | string;
  stored: boolean;
  size_bytes: number | string | null;
  content_type: string | null;
  kind: string;
  bundle_id: string | null;
  bundle_name: string | null;
  task_id: string;
  run_started_at: Date | string;
  pipeline_run_id: string | null;
  node_id: string | null;
  pipeline_graph_id: string | null;
  pipeline_run_started_at: Date | string | null;
  pipeline_name: string | null;
  task_name: string | null;
};

const toDate = (value: Date | string): Date =>
  value instanceof Date ? value : new Date(value);

const containsPattern = (q: string): string => `%${escapeLikePattern(q)}%`;

/**
 * Every word of `q`, as the `simple` parser splits it, as a prefix, all
 * required: `quart rev` finds "quarterly revenue". A `q` with no words
 * finds nothing.
 */
const contentQuery = (q: string): SQL =>
  sql`to_tsquery('simple', coalesce((
    select string_agg('''' || replace(replace(lexeme, '\\', '\\\\'), '''', '''''') || ''':*', ' & ')
    from unnest(to_tsvector('simple', ${q}::text))
  ), ''))`;

const HEADLINE_OPTIONS = `MaxFragments=1, MaxWords=24, MinWords=8, ShortWord=0, StartSel="", StopSel=""`;

const rowToHit = (row: RunOutputRow): RunOutputSearchHit => {
  const base = {
    artifactId: parseUuidV7(row.id),
    taskRunId: parseUuidV7(row.task_run_id),
    relativeStorePath: row.relative_store_path,
    sizeBytes: row.size_bytes === null ? null : Number(row.size_bytes),
    contentType: row.content_type,
    kind: row.kind as ArtifactKind,
    createdAt: toDate(row.created_at),
    stored: row.stored,
    bundle:
      row.bundle_id === null
        ? null
        : { id: parseUuidV7(row.bundle_id), name: row.bundle_name ?? "" },
  };
  if (
    row.pipeline_run_id !== null &&
    row.pipeline_graph_id !== null &&
    row.node_id !== null
  ) {
    return {
      ...base,
      place: {
        kind: "step",
        pipelineGraphId: parseUuidV7(row.pipeline_graph_id),
        pipelineName: row.pipeline_name ?? "",
        pipelineRunId: parseUuidV7(row.pipeline_run_id),
        runStartedAt: toDate(row.pipeline_run_started_at ?? row.run_started_at),
        nodeKey: row.node_id,
      },
    };
  }
  return {
    ...base,
    place: {
      kind: "other",
      taskId: parseUuidV7(row.task_id),
      taskName: row.task_name ?? UNNAMED_TASK_FOLDER_NAME,
      taskRunId: parseUuidV7(row.task_run_id),
      runStartedAt: toDate(row.run_started_at),
    },
  };
};

export class DrizzleFilesSearchRepo implements FilesSearchRepo {
  async searchFiles(
    projectId: UuidV7,
    q: string,
    options: { afterPath?: string | undefined; limit: number },
    dbExecutor?: DbExecutor,
  ): Promise<ProjectFileEntity[]> {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select()
      .from(projectFiles)
      .where(
        and(
          eq(projectFiles.projectId, projectId),
          sql`${projectFiles.path} ilike ${containsPattern(q)}`,
          options.afterPath === undefined
            ? undefined
            : gt(sql`${projectFiles.path} collate "C"`, options.afterPath),
        ),
      )
      .orderBy(asc(sql`${projectFiles.path} collate "C"`))
      .limit(options.limit);
    return rows.map(projectFileRowToEntity);
  }

  async searchContent(
    projectId: UuidV7,
    q: string,
    options: { afterPath?: string | undefined; limit: number },
    dbExecutor?: DbExecutor,
  ): Promise<ContentSearchHit[]> {
    const db = dbExecutor ?? getDb();
    const query = contentQuery(q);
    const rows = await db
      .select({
        file: projectFiles,
        headline: sql<string>`ts_headline('simple', ${projectFileContents.content}, ${query}, ${HEADLINE_OPTIONS})`,
      })
      .from(projectFileContents)
      .innerJoin(projectFiles, eq(projectFiles.id, projectFileContents.fileId))
      .where(
        and(
          eq(projectFileContents.projectId, projectId),
          sql`${projectFileContents.search} @@ ${query}`,
          eq(projectFileContents.revision, projectFiles.revision),
          sql`${projectFiles.path} not ilike ${containsPattern(q)}`,
          options.afterPath === undefined
            ? undefined
            : gt(sql`${projectFiles.path} collate "C"`, options.afterPath),
        ),
      )
      .orderBy(asc(sql`${projectFiles.path} collate "C"`))
      .limit(options.limit);
    return rows.map((row) => ({
      file: projectFileRowToEntity(row.file),
      snippet: tidySnippet(row.headline),
    }));
  }

  /**
   * Display names follow the `/runs` listing: a pipeline sharing its name
   * with another of the project's pipelines with outputs gets ` (key)`, an
   * `Other` Task sharing its name gets ` (last 4 of its id)`.
   */
  async searchRunOutputs(
    projectId: UuidV7,
    q: string,
    options: {
      after?: { createdAt: Date; id: string } | undefined;
      limit: number;
    },
    dbExecutor?: DbExecutor,
  ): Promise<RunOutputSearchHit[]> {
    const db = dbExecutor ?? getDb();
    const { after, limit } = options;
    const afterCondition =
      after === undefined
        ? sql`true`
        : sql`(date_trunc('milliseconds', a.created_at), a.id) < (${after.createdAt.toISOString()}::timestamptz, ${after.id}::uuid)`;
    const result = await db.execute<RunOutputRow>(sql`
      with outs as (
        select
          a.task_run_id,
          tr.task_id,
          nv.pipeline_run_id,
          pr.pipeline_graph_id
        from ${taskArtifacts} a
        join ${taskRuns} tr on tr.id = a.task_run_id
        left join ${nodeVisits} nv on nv.task_id = tr.task_id
        left join ${pipelineRuns} pr on pr.id = nv.pipeline_run_id
        where a.project_id = ${projectId}
          and a.deleted_at is null
      ),
      pipeline_names as (
        select
          pg.id,
          case when count(*) over (partition by pg.name) > 1
            then pg.name || ' (' || pg.key || ')'
            else pg.name
          end as name
        from ${pipelineGraphs} pg
        where pg.id in (
          select o.pipeline_graph_id from outs o where o.pipeline_graph_id is not null
        )
      ),
      task_names as (
        select
          t.id,
          case when count(*) over (partition by t.display_name) > 1
            then t.display_name || ' (' || right(t.id::text, ${RUN_SHORT_ID_LENGTH}) || ')'
            else t.display_name
          end as name
        from (
          select tk.id, coalesce(nullif(tk.name, ''), ${UNNAMED_TASK_FOLDER_NAME}::text) as display_name
          from ${tasks} tk
          where tk.id in (
            select o.task_id from outs o where o.pipeline_run_id is null
          )
        ) t
      ),
      hits as (
        select a.*
        from ${taskArtifacts} a
        where a.project_id = ${projectId}
          and a.deleted_at is null
          and a.relative_store_path ilike ${containsPattern(q)}
          and ${afterCondition}
        order by date_trunc('milliseconds', a.created_at) desc, a.id desc
        limit ${limit}
      )
      select
        a.id,
        a.task_run_id,
        a.relative_store_path,
        date_trunc('milliseconds', a.created_at) as created_at,
        a.store_ref is not null as stored,
        a.size_bytes,
        a.content_type,
        a.kind,
        a.bundle_id,
        b.name as bundle_name,
        tr.task_id,
        coalesce(tr.started_at, tr.created_at) as run_started_at,
        nv.pipeline_run_id,
        nv.node_id,
        pr.pipeline_graph_id,
        coalesce(pr.started_at, pr.created_at) as pipeline_run_started_at,
        pn.name as pipeline_name,
        tn.name as task_name
      from hits a
      join ${taskRuns} tr on tr.id = a.task_run_id
      left join ${nodeVisits} nv on nv.task_id = tr.task_id
      left join ${pipelineRuns} pr on pr.id = nv.pipeline_run_id
      left join pipeline_names pn on pn.id = pr.pipeline_graph_id
      left join task_names tn on tn.id = tr.task_id and nv.pipeline_run_id is null
      left join ${taskArtifactBundles} b on b.id = a.bundle_id
      order by date_trunc('milliseconds', a.created_at) desc, a.id desc
    `);
    return result.rows.map(rowToHit);
  }
}
