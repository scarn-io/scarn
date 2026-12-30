import { sql, type SQL } from "drizzle-orm";
import type { AnyJsonValue } from "@scarn/core/common/contracts/json";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { ConversationStatus } from "@scarn/core/conversations/conversation/contracts/conversation-status";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  conversationMessages,
  conversations,
  nodeVisitQuestions,
  taskRuns,
  tasks,
  workItems,
} from "@scarn/core/lib/db/schema";
import type { TaskRunStatus } from "@scarn/core/tasks/task-run/contracts/task-run-terms";
import type {
  ProjectRunCountGroup,
  ProjectRunKeyRecord,
  ProjectRunsCountFilter,
  PipelineNodeLiveCountRecord,
  PipelineRunTotalsRecord,
  ProjectRunLatestTaskRun,
  ProjectRunsPageFilter,
  ProjectRunsQueryNames,
  ProjectRunsReader,
  ProjectRunsResolvedNames,
  ProjectRunsScope,
  ProjectRunTaskConversation,
} from "../application/project-runs-reader";
import type {
  ProjectRunLookupKind,
  ProjectRunStatus,
  ProjectRunType,
} from "../contracts/project-runs-contracts";
import {
  pipelineNodeLiveCountsSql,
  pipelineTotalsSql,
  type RawNodeLiveCountRow,
  type RawPipelineTotalsRow,
} from "./pipeline-live-counts-sql";
import {
  projectRunCountGroupsSql,
  toCountGroup,
  type RawCountRow,
} from "./project-runs-counts-sql";
import {
  queryNamePairs,
  resolveQueryNamesSql,
  toResolvedNames,
  type RawResolvedNameRow,
} from "./project-runs-names-sql";
import { projectRunRowsSql } from "./project-runs-sql";
import { projectRunsPageTail } from "./project-runs-where-sql";

const isoUtc = (column: string, fraction: "MS" | "US") =>
  sql.raw(
    `to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.${fraction}"Z"')`,
  );

/**
 * How much of a message body a row reads: the title and status line cut it
 * far shorter, as the Task summary reads do (`taskLastAgentMessageSql`).
 */
const MESSAGE_TEXT_LENGTH = 1000;

const uuidList = (ids: readonly string[]): SQL =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );

type RawKeyRow = {
  type: ProjectRunType;
  id: string;
  status: ProjectRunStatus;
  outcome: string | null;
  updated_at_key: string;
  created_at_key: string;
  what_ran_name: string;
  run_waiter_user_ids: string[];
  work_item_id: string | null;
  work_item_platform_key: string | null;
  work_item_title: string | null;
  parent_id: string | null;
  parent_platform_key: string | null;
  parent_title: string | null;
};

const toKeyRecord = (row: RawKeyRow): ProjectRunKeyRecord => ({
  type: row.type,
  id: parseUuidV7(row.id),
  status: row.status,
  outcome: row.outcome,
  updatedAt: row.updated_at_key,
  createdAt: row.created_at_key,
  whatRanName: row.what_ran_name,
  workItem:
    row.work_item_id === null ||
    row.work_item_platform_key === null ||
    row.work_item_title === null
      ? null
      : {
          id: parseUuidV7(row.work_item_id),
          platformKey: row.work_item_platform_key,
          title: row.work_item_title,
          parent:
            row.parent_id === null ||
            row.parent_platform_key === null ||
            row.parent_title === null
              ? null
              : {
                  id: parseUuidV7(row.parent_id),
                  platformKey: row.parent_platform_key,
                  title: row.parent_title,
                },
        },
  runWaiterUserIds: [...new Set(row.run_waiter_user_ids.map(parseUuidV7))],
});

const selectKeys = async (
  scope: ProjectRunsScope,
  atNode: readonly string[] | undefined,
  tail: SQL,
  dbExecutor?: DbExecutor,
): Promise<ProjectRunKeyRecord[]> => {
  const rows = await (dbExecutor ?? getDb()).execute<RawKeyRow>(sql`
    select x.type, x.id, x.status, x.outcome, ${isoUtc("x.updated_at", "US")} as updated_at_key,
      ${isoUtc("x.created_at", "US")} as created_at_key, x.what_ran_name, x.run_waiter_user_ids,
      w.id as work_item_id, w.platform_key as work_item_platform_key,
      w.title as work_item_title, p.id as parent_id,
      p.platform_key as parent_platform_key, p.title as parent_title
    from (${projectRunRowsSql(scope, atNode)}) x
    left join ${workItems} w on w.id = x.work_item_id
    left join ${workItems} p on p.id = w.parent_work_item_id
    ${tail}
  `);
  return rows.rows.map(toKeyRecord);
};

export class DrizzleProjectRunsReader implements ProjectRunsReader {
  async listPage(
    scope: ProjectRunsScope,
    filter: ProjectRunsPageFilter,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectRunKeyRecord[]> {
    const tail = projectRunsPageTail(scope, filter);
    return tail === null
      ? []
      : selectKeys(scope, filter.atNode, tail, dbExecutor);
  }

  async findKey(
    scope: ProjectRunsScope,
    kind: ProjectRunLookupKind,
    id: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectRunKeyRecord | null> {
    const types =
      kind === "task" ? sql`('step', 'task')` : sql`(${kind}::text)`;
    const [key] = await selectKeys(
      scope,
      undefined,
      sql`where x.id = ${id}::uuid and x.type in ${types} limit 1`,
      dbExecutor,
    );
    return key ?? null;
  }

  async countGroups(
    scope: ProjectRunsScope,
    filter: ProjectRunsCountFilter,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectRunCountGroup[]> {
    const rows = await (dbExecutor ?? getDb()).execute<RawCountRow>(
      projectRunCountGroupsSql(scope, filter),
    );
    return rows.rows.map(toCountGroup);
  }

  async resolveQueryNames(
    projectId: UuidV7,
    names: ProjectRunsQueryNames,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectRunsResolvedNames> {
    const pairs = queryNamePairs(names);
    if (pairs.names.length === 0) {
      return toResolvedNames([]);
    }
    const rows = await (dbExecutor ?? getDb()).execute<RawResolvedNameRow>(
      resolveQueryNamesSql(projectId, pairs),
    );
    return toResolvedNames(rows.rows);
  }

  async loadOpenQuestionBodies(
    pipelineRunIds: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<Map<UuidV7, string>> {
    if (pipelineRunIds.length === 0) {
      return new Map();
    }
    const rows = await (dbExecutor ?? getDb()).execute<{
      visit_id: string;
      body: string;
    }>(sql`
      select distinct on (q.visit_id) q.visit_id, q.body
      from ${nodeVisitQuestions} q
      where q.pipeline_run_id in (${uuidList(pipelineRunIds)}) and q.status = 'open'
      order by q.visit_id, q.created_at desc, q.id desc
    `);
    return new Map(
      rows.rows.map((row) => [parseUuidV7(row.visit_id), row.body]),
    );
  }

  async loadLatestTaskRuns(
    taskIds: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<Map<UuidV7, ProjectRunLatestTaskRun>> {
    if (taskIds.length === 0) {
      return new Map();
    }
    const rows = await (dbExecutor ?? getDb()).execute<{
      task_id: string;
      status: TaskRunStatus;
      error_json: AnyJsonValue | null;
    }>(sql`
      select distinct on (r.task_id) r.task_id, (case
          when r.status = 'running' and r.execution_deadline_at <= now() then 'timeout'
          when r.status = 'running' and r.lease_expires_at <= now() then 'abandoned'
          else r.status::text
        end) as status, r.error_json
      from ${taskRuns} r
      where r.task_id in (${uuidList(taskIds)})
      order by r.task_id, r.turn desc, r.attempt desc
    `);
    return new Map(
      rows.rows.map((row) => [
        parseUuidV7(row.task_id),
        { status: row.status, errorJson: row.error_json },
      ]),
    );
  }

  async loadTaskConversations(
    taskIds: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<Map<UuidV7, ProjectRunTaskConversation>> {
    if (taskIds.length === 0) {
      return new Map();
    }
    const rows = await (dbExecutor ?? getDb()).execute<{
      task_id: string;
      status: ConversationStatus;
      first_person_message: string | null;
      last_agent_message: string | null;
    }>(sql`
      select t.id as task_id, c.status,
        (select left(m.body, ${MESSAGE_TEXT_LENGTH}) from ${conversationMessages} m
          where m.conversation_id = c.id and m.author_kind = 'person'
          order by m.created_at asc, m.id asc limit 1) as first_person_message,
        coalesce(
          (select left(m.body, ${MESSAGE_TEXT_LENGTH}) from ${conversationMessages} m
            join ${taskRuns} r on r.id = m.task_run_id
            where m.conversation_id = c.id and m.author_kind = 'agent' and r.task_id = t.id
            order by m.created_at desc, m.id desc limit 1),
          (select left(m.body, ${MESSAGE_TEXT_LENGTH}) from ${conversationMessages} m
            where m.conversation_id = c.id and m.author_kind = 'agent'
              and not exists (
                select 1 from ${tasks} n
                where n.conversation_id = c.id and (n.created_at, n.id) > (t.created_at, t.id)
              )
            order by m.created_at desc, m.id desc limit 1)
        ) as last_agent_message
      from ${tasks} t
      join ${conversations} c on c.id = t.conversation_id
      where t.id in (${uuidList(taskIds)})
    `);
    return new Map(
      rows.rows.map((row) => [
        parseUuidV7(row.task_id),
        {
          status: row.status,
          firstPersonMessage: row.first_person_message,
          lastAgentMessage: row.last_agent_message,
        },
      ]),
    );
  }

  async pipelineLiveCounts(
    projectId: UuidV7,
    since: Date,
    viewerUserId: UuidV7 | null,
    dbExecutor?: DbExecutor,
  ): Promise<{
    pipelines: PipelineRunTotalsRecord[];
    nodes: PipelineNodeLiveCountRecord[];
  }> {
    const db = dbExecutor ?? getDb();
    const [totals, nodes] = await Promise.all([
      db.execute<RawPipelineTotalsRow>(
        pipelineTotalsSql(projectId, since, viewerUserId),
      ),
      db.execute<RawNodeLiveCountRow>(
        pipelineNodeLiveCountsSql(projectId, since),
      ),
    ]);
    return {
      pipelines: totals.rows.map((row) => ({
        pipelineDefinitionId: parseUuidV7(row.pipeline_definition_id),
        inProgress: row.in_progress,
        doneThisWeek: row.done_this_week,
      })),
      nodes: nodes.rows.map((row) => ({
        pipelineDefinitionId: parseUuidV7(row.pipeline_definition_id),
        nodeId: row.node_id,
        running: row.running,
        waiting: row.waiting,
        failed: row.failed,
        lanes: row.lanes,
      })),
    };
  }
}
