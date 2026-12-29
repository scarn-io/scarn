/**
 * The `where`, `order by` and keyset condition of a Runs list page, over the
 * rows of `projectRunRowsSql` aliased `x`. Every value filter matches any of
 * its `in` values and none of its `notIn` values; a row with no value (a null
 * column) never matches, so `notIn` keeps it; `and` adds its own conditions.
 */
import { sql, type SQL } from "drizzle-orm";
import type {
  ProjectRunsFacetFilter,
  ProjectRunsPageFilter,
  ProjectRunsScope,
  ProjectRunsStarter,
  ProjectRunsTimeRange,
  ProjectRunsValueFilter,
} from "../application/project-runs-reader";
import type { ProjectRunsSort } from "../contracts/project-runs-contracts";

type ArrayType = "text" | "uuid";

export const arrayOf = (values: readonly string[], type: ArrayType): SQL =>
  sql`array[${sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  )}]::${sql.raw(type)}[]`;

/** `x = any(...)` for `in`, `x is null or x <> all(...)` for `notIn`. */
export const valueFilterConditions = (
  column: SQL,
  filter: ProjectRunsValueFilter<string> | undefined,
  type: ArrayType = "text",
): SQL[] => [
  ...(filter?.in === undefined
    ? []
    : [
        filter.in.length === 0
          ? sql`false`
          : sql`${column} = any(${arrayOf(filter.in, type)})`,
      ]),
  ...(filter?.notIn === undefined || filter.notIn.length === 0
    ? []
    : [
        sql`(${column} is null or ${column} <> all(${arrayOf(filter.notIn, type)}))`,
      ]),
  ...(filter?.and === undefined
    ? []
    : valueFilterConditions(column, filter.and, type)),
];

/**
 * Conditions for a filter whose values each match by their own predicate:
 * any of `in`, and not any of `notIn` (a null predicate counts as no match).
 */
export const predicateFilterConditions = <T>(
  filter: ProjectRunsValueFilter<T> | undefined,
  predicate: (value: T) => SQL,
): SQL[] => {
  const anyOf = (values: readonly T[]): SQL =>
    values.length === 0
      ? sql`false`
      : sql`(${sql.join(values.map(predicate), sql` or `)})`;
  return [
    ...(filter?.in === undefined ? [] : [anyOf(filter.in)]),
    ...(filter?.notIn === undefined || filter.notIn.length === 0
      ? []
      : [sql`not coalesce(${anyOf(filter.notIn)}, false)`]),
    ...(filter?.and === undefined
      ? []
      : predicateFilterConditions(filter.and, predicate)),
  ];
};

const startedByMatch =
  (scope: ProjectRunsScope) =>
  (value: ProjectRunsStarter): SQL =>
    typeof value === "object"
      ? sql`x.started_by_user_id = ${value.userId}::uuid`
      : value === "me"
        ? sql`x.started_by_user_id = ${scope.actorUserId}::uuid`
        : value === "scheduled"
          ? sql`x.started_by_schedule_id is not null`
          : sql`(x.started_by_user_id is null and x.started_by_automation_id = ${value}::uuid)`;

const rangeConditions = (
  column: SQL,
  range: ProjectRunsTimeRange | undefined,
): SQL[] => [
  ...(range?.from === undefined
    ? []
    : [sql`${column} >= ${range.from.toISOString()}::timestamptz`]),
  ...(range?.until === undefined
    ? []
    : [sql`${column} < ${range.until.toISOString()}::timestamptz`]),
];

/**
 * The conditions of the filters no facet counts (`no:item` and the date
 * ranges), which the counts apply in SQL.
 */
export const uncountedConditions = (filter: ProjectRunsFacetFilter): SQL[] => [
  ...(filter.noWorkItem === undefined
    ? []
    : [
        filter.noWorkItem
          ? sql`x.work_item_id is null`
          : sql`x.work_item_id is not null`,
      ]),
  ...rangeConditions(sql`x.updated_at`, filter.updated),
  ...rangeConditions(sql`x.created_at`, filter.created),
];

/** The conditions every facet of `filter` adds. */
export const facetConditions = (
  scope: ProjectRunsScope,
  filter: ProjectRunsFacetFilter,
): SQL[] => [
  ...valueFilterConditions(sql`x.what_ran_key`, filter.whatRan),
  ...predicateFilterConditions(filter.startedBy, startedByMatch(scope)),
  ...valueFilterConditions(
    sql`x.started_by_user_id`,
    filter.startedByUserIds,
    "uuid",
  ),
  ...valueFilterConditions(sql`x.type`, filter.kinds),
  ...valueFilterConditions(sql`x.outcome`, filter.outcomes),
  ...uncountedConditions(filter),
  ...(filter.atNode === undefined ? [] : [sql`x.at_node`]),
];

const SORT_COLUMN: Record<ProjectRunsSort, SQL> = {
  "updated-desc": sql.raw("x.updated_at"),
  "updated-asc": sql.raw("x.updated_at"),
  "created-desc": sql.raw("x.created_at"),
  "created-asc": sql.raw("x.created_at"),
};

const isDescending = (sort: ProjectRunsSort): boolean => sort.endsWith("-desc");

/**
 * The `where … order by … limit …` of a page, or null when no status is
 * asked for (the page is empty).
 */
export const projectRunsPageTail = (
  scope: ProjectRunsScope,
  filter: ProjectRunsPageFilter,
): SQL | null => {
  if (filter.statuses.length === 0) {
    return null;
  }
  const column = SORT_COLUMN[filter.sort];
  const descending = isDescending(filter.sort);
  const conditions = [
    ...valueFilterConditions(sql`x.status`, {
      in: filter.statuses,
      notIn: filter.notStatuses,
    }),
    ...facetConditions(scope, filter),
    ...(filter.before === undefined
      ? []
      : [
          sql`(${column}, x.id) ${sql.raw(descending ? "<" : ">")} (${filter.before.key}::timestamptz, ${filter.before.id}::uuid)`,
        ]),
  ];
  const direction = sql.raw(descending ? "desc" : "asc");
  return sql`where ${sql.join(conditions, sql` and `)}
    order by ${column} ${direction}, x.id ${direction}
    limit ${filter.limit}`;
};
