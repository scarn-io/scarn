/**
 * The Runs list's count groups in one statement: the scope's rows, narrowed
 * by the filters no facet counts, grouped by status and every facet value.
 * The starter's username joins in here so the `by:` facet has its label.
 */
import { sql, type SQL } from "drizzle-orm";
import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { automations } from "@scarn/core/lib/db/schema";
import { identityUsers } from "@scarn/core/organizations/organization/infra/identity-org-read-model";
import type {
  ProjectRunCountGroup,
  ProjectRunsCountFilter,
  ProjectRunsScope,
} from "../application/project-runs-reader";
import type {
  ProjectRunStatus,
  ProjectRunType,
} from "../contracts/project-runs-contracts";
import { projectRunRowsSql } from "./project-runs-sql";
import { uncountedConditions } from "./project-runs-where-sql";

export type RawCountRow = {
  status: ProjectRunStatus;
  type: ProjectRunType;
  what_ran_key: string;
  what_ran_name: string;
  automation_id: string | null;
  automation_key: string | null;
  automation_title: string | null;
  by_actor: boolean;
  started_by_user_id: string | null;
  started_by_username: string | null;
  outcome: string | null;
  scheduled: boolean;
  at_node: boolean;
  count: number;
};

export const toCountGroup = (row: RawCountRow): ProjectRunCountGroup => ({
  status: row.status,
  type: row.type,
  whatRanFilter: row.type === "task" ? row.type : parseUuidV7(row.what_ran_key),
  whatRanName: row.what_ran_name,
  startedByAutomation:
    row.automation_id === null || row.automation_key === null
      ? null
      : {
          id: parseUuidV7(row.automation_id),
          key: row.automation_key,
          title: row.automation_title,
        },
  startedByActor: row.by_actor,
  startedByUserId:
    row.started_by_user_id === null
      ? null
      : parseUuidV7(row.started_by_user_id),
  startedByUsername: row.started_by_username,
  outcome: row.outcome,
  scheduled: row.scheduled,
  atNode: row.at_node,
  count: row.count,
});

export const projectRunCountGroupsSql = (
  scope: ProjectRunsScope,
  filter: ProjectRunsCountFilter,
): SQL => {
  const conditions = uncountedConditions(filter);
  return sql`
    select x.status, x.type, x.what_ran_key, x.what_ran_name,
      a.id as automation_id, a.key as automation_key, a.title as automation_title,
      coalesce(x.started_by_user_id = ${scope.actorUserId}::uuid, false) as by_actor,
      x.started_by_user_id, u.username as started_by_username, x.outcome,
      x.started_by_schedule_id is not null as scheduled,
      x.at_node, count(*)::int as count
    from (${projectRunRowsSql(scope, filter.atNode)}) x
    left join ${automations} a
      on a.id = x.started_by_automation_id and x.started_by_user_id is null
    left join ${identityUsers} u on u.id = x.started_by_user_id
    ${conditions.length === 0 ? sql`` : sql`where ${sql.join(conditions, sql` and `)}`}
    group by x.status, x.type, x.what_ran_key, x.what_ran_name, a.id, a.key,
      a.title, by_actor, x.started_by_user_id, u.username, x.outcome, scheduled,
      x.at_node
  `;
};
