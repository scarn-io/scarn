/**
 * Resolves a Runs query's names to ids in one statement: each `(kind, name)`
 * pair joins laterally onto the table its kind names, matching
 * case-insensitively by name (or key, title, username, platform key) or by id.
 * `pipeline:` and `step:` filter the same "what ran" id, so an id given to
 * either matches a pipeline or a step definition: old `?whatRan=<id>` links
 * don't say which kind the id is.
 */
import { sql, type SQL } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import {
  automationSchedules,
  automations,
  pipelineGraphs,
  projectMemberships,
  stepDefinitions,
  workItems,
} from "@scarn/core/lib/db/schema";
import { identityUsers } from "@scarn/core/organizations/organization/infra/identity-org-read-model";
import {
  projectRunsNameKindValues,
  type ProjectRunsNameKind,
  type ProjectRunsQueryNames,
  type ProjectRunsResolvedNames,
} from "../application/project-runs-reader";
import { arrayOf } from "./project-runs-where-sql";

export type RawResolvedNameRow = {
  kind: ProjectRunsNameKind;
  name: string;
  id: string;
};

/** The `(kind, name)` pairs to resolve, names lower-cased and de-duplicated. */
export const queryNamePairs = (
  names: ProjectRunsQueryNames,
): { kinds: string[]; names: string[] } => {
  const pairs = new Map<string, [ProjectRunsNameKind, string]>();
  for (const kind of projectRunsNameKindValues) {
    for (const name of names[kind] ?? []) {
      const lower = name.toLowerCase();
      pairs.set(`${kind}\u0000${lower}`, [kind, lower]);
    }
  }
  return {
    kinds: [...pairs.values()].map(([kind]) => kind),
    names: [...pairs.values()].map(([, name]) => name),
  };
};

const matches = (column: SQL, id: SQL) =>
  sql`(lower(${column}) = i.name or ${id}::text = i.name)`;

/** One row per id a name matched in `projectId`. */
export const resolveQueryNamesSql = (
  projectId: UuidV7,
  pairs: { kinds: string[]; names: string[] },
) => sql`
  select i.kind, i.name, m.id::text as id
  from unnest(${arrayOf(pairs.kinds, "text")}, ${arrayOf(pairs.names, "text")}) as i(kind, name)
  join lateral (
    select g.id from ${pipelineGraphs} g
    where g.project_id = ${projectId}
      and ((i.kind = 'pipeline' and ${matches(sql`g.name`, sql`g.id`)})
        or (i.kind = 'step' and g.id::text = i.name))
    union all
    select sd.id from ${stepDefinitions} sd
    where sd.project_id = ${projectId}
      and ((i.kind = 'step' and ${matches(sql`sd.name`, sql`sd.id`)})
        or (i.kind = 'pipeline' and sd.id::text = i.name))
    union all
    select a.id from ${automations} a
    where i.kind = 'automation' and a.project_id = ${projectId}
      and (lower(a.key) = i.name or ${matches(sql`a.title`, sql`a.id`)})
    union all
    select u.id from ${identityUsers} u
    join ${projectMemberships} pm on pm.user_id = u.id and pm.project_id = ${projectId}
    where i.kind = 'user' and ${matches(sql`u.username`, sql`u.id`)}
    union all
    select w.id from ${workItems} w
    where i.kind = 'workItem' and w.project_id = ${projectId}
      and ${matches(sql`w.platform_key`, sql`w.id`)}
    union all
    select s.id from ${automationSchedules} s
    join ${automations} sa on sa.id = s.automation_id and sa.project_id = ${projectId}
    where i.kind = 'schedule' and ${matches(sql`s.key`, sql`s.id`)}
  ) m on true`;

export const toResolvedNames = (
  rows: readonly RawResolvedNameRow[],
): ProjectRunsResolvedNames => {
  const byKind = Object.fromEntries(
    projectRunsNameKindValues.map((kind) => [
      kind,
      new Map<string, UuidV7[]>(),
    ]),
  ) as Record<ProjectRunsNameKind, Map<string, UuidV7[]>>;
  for (const row of rows) {
    const ids = byKind[row.kind].get(row.name) ?? [];
    const id = parseUuidV7(row.id);
    if (!ids.includes(id)) ids.push(id);
    byKind[row.kind].set(row.name, ids);
  }
  return byKind;
};
