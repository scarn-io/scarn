import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  PROJECT_RUN_STATUS_TABS,
  projectRunStatusValues,
  type ProjectRunsSort,
  type ProjectRunStatus,
  type ProjectRunWhatRanFilter,
} from "../contracts/project-runs-contracts";
import {
  parseRunsDate,
  parseRunsQuery,
  RUNS_QUERY_ME,
  RUNS_QUERY_SCHEDULED,
  tokenizeRunsQuery,
  type RunsQueryFilter,
  type RunsQueryValues,
} from "../contracts/project-runs-query";
import type {
  ProjectRunsFacetFilter,
  ProjectRunsNameKind,
  ProjectRunsReader,
  ProjectRunsResolvedNames,
  ProjectRunsScope,
  ProjectRunsStarter,
  ProjectRunsTimeRange,
  ProjectRunsValueFilter,
} from "./project-runs-reader";

/** What a Runs query selects once its names are ids. */
export type ResolvedRunsQuery = {
  scope: Pick<ProjectRunsScope, "q" | "notQ" | "workItemId" | "scheduleId">;
  facets: ProjectRunsFacetFilter;
  /** The statuses `is:` and `status:` allow; undefined when neither is used. */
  statuses: readonly ProjectRunStatus[] | undefined;
  notStatuses: readonly ProjectRunStatus[];
  /** Set only when the query has a `sort:`. */
  sort: ProjectRunsSort | undefined;
  problems: string[];
};

/** Both filters must hold. */
export const bothFilters = <T>(
  left: ProjectRunsValueFilter<T> | undefined,
  right: ProjectRunsValueFilter<T> | undefined,
): ProjectRunsValueFilter<T> | undefined =>
  left === undefined
    ? right
    : right === undefined
      ? left
      : { ...left, and: bothFilters(left.and, right) };

const isSpecialStarter = (value: string) =>
  value.toLowerCase() === RUNS_QUERY_ME ||
  value.toLowerCase() === RUNS_QUERY_SCHEDULED;

const namesOf = (values: RunsQueryValues) => [
  ...values.include,
  ...values.exclude,
];

const NOT_FOUND: Record<string, (name: string) => string> = {
  pipeline: (name) => `No pipeline named “${name}”`,
  step: (name) => `No step named “${name}”`,
  by: (name) => `No member or automation named “${name}”`,
  item: (name) => `No work item “${name}”`,
  schedule: (name) => `No schedule “${name}”`,
};

/**
 * Turns a qualifier's names into a value filter. A name matching nothing is
 * a problem and is left out; an include list none of whose names match
 * becomes `in: []`, which matches nothing.
 */
const resolveValues = <T>(
  qualifier: keyof typeof NOT_FOUND,
  values: RunsQueryValues,
  resolve: (name: string) => T[],
  problems: string[],
): ProjectRunsValueFilter<T> | undefined => {
  const idsOf = (names: readonly string[]) =>
    names.flatMap((name) => {
      const ids = resolve(name);
      if (ids.length === 0) problems.push(NOT_FOUND[qualifier]?.(name) ?? name);
      return ids;
    });
  const included = values.include.length > 0 ? idsOf(values.include) : null;
  const excluded = idsOf(values.exclude);
  if (included === null && excluded.length === 0) return undefined;
  return {
    ...(included === null ? {} : { in: included }),
    ...(excluded.length === 0 ? {} : { notIn: excluded }),
  };
};

const statusesOfBucket = (bucket: keyof typeof PROJECT_RUN_STATUS_TABS) =>
  PROJECT_RUN_STATUS_TABS[bucket] as readonly ProjectRunStatus[];

/** `is:` and `status:` each restrict; negated ones drop their statuses. */
const statusesOf = (filter: RunsQueryFilter) => {
  let statuses: readonly ProjectRunStatus[] | undefined;
  const restrict = (allowed: readonly ProjectRunStatus[]) => {
    statuses = (statuses ?? projectRunStatusValues).filter((status) =>
      allowed.includes(status),
    );
  };
  if (filter.is.include.length > 0) {
    restrict(filter.is.include.flatMap(statusesOfBucket));
  }
  if (filter.status.include.length > 0) restrict(filter.status.include);
  return {
    statuses,
    notStatuses: [
      ...filter.is.exclude.flatMap(statusesOfBucket),
      ...filter.status.exclude,
    ],
  };
};

const later = (a: number | null | undefined, b: number | null) =>
  a == null ? b : b === null ? a : Math.max(a, b);

const earlier = (a: number | null | undefined, b: number | null) =>
  a == null ? b : b === null ? a : Math.min(a, b);

/**
 * Every date value must hold. A negated one-sided value flips its side
 * (`-updated:>X` is `updated:<=X`); a negated two-sided one is a problem.
 */
const rangeOf = (
  key: "updated" | "created",
  values: RunsQueryValues,
  now: number,
  problems: string[],
): ProjectRunsTimeRange | undefined => {
  if (values.include.length === 0 && values.exclude.length === 0) {
    return undefined;
  }
  let from: number | null = null;
  let until: number | null = null;
  for (const value of values.include) {
    const range = parseRunsDate(value, now);
    if (!range) continue;
    from = later(from, range.from);
    until = earlier(until, range.until);
  }
  for (const value of values.exclude) {
    const range = parseRunsDate(value, now);
    if (!range) continue;
    if (range.from !== null && range.until !== null) {
      problems.push(`“-${key}:${value}” can't be negated`);
    } else if (range.from !== null) {
      until = earlier(until, range.from);
    } else if (range.until !== null) {
      from = later(from, range.until);
    }
  }
  return {
    ...(from === null ? {} : { from: new Date(from) }),
    ...(until === null ? {} : { until: new Date(until) }),
  };
};

const noWorkItemOf = (filter: RunsQueryFilter, problems: string[]) => {
  const include = filter.no.include.length > 0;
  const exclude = filter.no.exclude.length > 0;
  if (include && exclude) {
    problems.push("“no:item” and “-no:item” cancel out");
    return undefined;
  }
  return include ? true : exclude ? false : undefined;
};

const lookup =
  (names: ProjectRunsResolvedNames, kind: ProjectRunsNameKind) =>
  (name: string): UuidV7[] => [...(names[kind].get(name.toLowerCase()) ?? [])];

const starterOf =
  (names: ProjectRunsResolvedNames) =>
  (name: string): ProjectRunsStarter[] => {
    const lower = name.toLowerCase();
    if (lower === RUNS_QUERY_ME) return ["me"];
    if (lower === RUNS_QUERY_SCHEDULED) return ["scheduled"];
    return [
      ...lookup(names, "automation")(name),
      ...lookup(names, "user")(name).map((userId) => ({ userId })),
    ];
  };

const toResolved = (
  filter: RunsQueryFilter,
  names: ProjectRunsResolvedNames,
  hasSort: boolean,
  now: number,
  problems: string[],
): ResolvedRunsQuery => {
  const pipelines = resolveValues(
    "pipeline",
    filter.pipeline,
    lookup(names, "pipeline"),
    problems,
  );
  const steps = resolveValues(
    "step",
    filter.step,
    lookup(names, "step"),
    problems,
  );
  if (filter.node.exclude.length > 0) {
    problems.push("“-node:” isn't supported");
  }
  const { statuses, notStatuses } = statusesOf(filter);
  const kinds = filter.kind;
  const outcomes = filter.outcome;
  return {
    scope: {
      ...(filter.text.include.length > 0 ? { q: filter.text.include } : {}),
      ...(filter.text.exclude.length > 0 ? { notQ: filter.text.exclude } : {}),
      workItemId: resolveValues(
        "item",
        filter.item,
        lookup(names, "workItem"),
        problems,
      ),
      scheduleId: resolveValues(
        "schedule",
        filter.schedule,
        lookup(names, "schedule"),
        problems,
      ),
    },
    facets: {
      whatRan: bothFilters<ProjectRunWhatRanFilter>(pipelines, steps),
      startedBy: resolveValues("by", filter.by, starterOf(names), problems),
      ...(kinds.include.length + kinds.exclude.length > 0
        ? {
            kinds: {
              ...(kinds.include.length > 0 ? { in: kinds.include } : {}),
              notIn: kinds.exclude,
            },
          }
        : {}),
      ...(outcomes.include.length + outcomes.exclude.length > 0
        ? {
            outcomes: {
              ...(outcomes.include.length > 0 ? { in: outcomes.include } : {}),
              notIn: outcomes.exclude,
            },
          }
        : {}),
      noWorkItem: noWorkItemOf(filter, problems),
      updated: rangeOf("updated", filter.updated, now, problems),
      created: rangeOf("created", filter.created, now, problems),
      ...(filter.node.include.length > 0
        ? { atNode: filter.node.include }
        : {}),
    },
    statuses,
    notStatuses,
    sort: hasSort ? filter.sort : undefined,
    problems: [...new Set(problems)],
  };
};

/**
 * Parses a Runs query and resolves its names to ids in the project with one
 * read. Names that match nothing come back as problems.
 */
export const resolveRunsQuery = async (
  projectId: UuidV7,
  text: string,
  now: Date,
  deps: {
    projectRunsReader: Pick<ProjectRunsReader, "resolveQueryNames">;
    dbExecutor?: DbExecutor;
  },
): Promise<ResolvedRunsQuery> => {
  const { filter, problems } = parseRunsQuery(text);
  const names = await deps.projectRunsReader.resolveQueryNames(
    projectId,
    {
      pipeline: namesOf(filter.pipeline),
      step: namesOf(filter.step),
      automation: namesOf(filter.by).filter((name) => !isSpecialStarter(name)),
      user: namesOf(filter.by).filter((name) => !isSpecialStarter(name)),
      workItem: namesOf(filter.item),
      schedule: namesOf(filter.schedule),
    },
    deps.dbExecutor,
  );
  const hasSort = tokenizeRunsQuery(text).some(
    (token) => token.valid && token.key === "sort",
  );
  return toResolved(filter, names, hasSort, now.getTime(), problems);
};
