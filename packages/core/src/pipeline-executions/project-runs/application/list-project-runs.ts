import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import {
  CoreValidationError,
  ResourceNotFoundError,
} from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { ProjectRepo } from "@scarn/core/projects/project/application/project-repo";
import { getProjectInputSchema } from "@scarn/core/projects/project/contracts/project-contracts";
import {
  listProjectRunsQuerySchema,
  projectRunsSortValues,
  projectRunStatusesOf,
  type ListProjectRunsQuery,
  type ListProjectRunsQueryInput,
  type ProjectRunsPageContract,
  type ProjectRunsSort,
} from "../contracts/project-runs-contracts";
import {
  hydrateProjectRuns,
  type HydrateProjectRunsDeps,
} from "./hydrate-project-runs";
import { projectRunsCounts } from "./project-runs-counts";
import type {
  ProjectRunsCursor,
  ProjectRunsFacetFilter,
  ProjectRunsScope,
} from "./project-runs-reader";
import {
  bothFilters,
  resolveRunsQuery,
  type ResolvedRunsQuery,
} from "./resolve-runs-query";

export type ListProjectRunsDeps = HydrateProjectRunsDeps & {
  userAuthz: UserAuthorizationService;
  projectRepo: Pick<ProjectRepo, "load">;
  /** For relative dates in `query`. */
  now?: () => Date;
};

const invalidCursor = () =>
  new CoreValidationError(
    "The cursor is not valid",
    "INVALID_PROJECT_RUNS_CURSOR",
  );

/**
 * `before` is opaque: the sort, the sorted time at microsecond precision and
 * the row id.
 */
export const encodeProjectRunsCursor = (cursor: ProjectRunsCursor): string =>
  Buffer.from(`${cursor.sort}|${cursor.key}|${cursor.id}`).toString(
    "base64url",
  );

const isSort = (value: string): value is ProjectRunsSort =>
  (projectRunsSortValues as readonly string[]).includes(value);

/** The cursor in `value`; invalid unless it came from a page sorted by `sort`. */
export const decodeProjectRunsCursor = (
  value: string,
  sort: ProjectRunsSort,
): ProjectRunsCursor => {
  const [cursorSort, key, id, ...rest] = Buffer.from(value, "base64url")
    .toString("utf8")
    .split("|");
  if (
    rest.length > 0 ||
    cursorSort !== sort ||
    !isSort(cursorSort) ||
    !key ||
    !id ||
    Number.isNaN(Date.parse(key))
  ) {
    throw invalidCursor();
  }
  try {
    return { sort: cursorSort, key, id: parseUuidV7(id) };
  } catch {
    throw invalidCursor();
  }
};

const valuesOf = <T>(value: T | undefined) =>
  value === undefined ? undefined : { in: [value] };

const atNodeNeedsPipeline = () =>
  new CoreValidationError(
    "atNode needs a pipeline definition as whatRan",
    "PROJECT_RUNS_AT_NODE_NEEDS_PIPELINE",
  );

const NO_QUERY: ResolvedRunsQuery = {
  scope: {},
  facets: {},
  statuses: undefined,
  notStatuses: [],
  sort: undefined,
  problems: [],
};

const intersect = <T>(left: readonly T[], right: readonly T[] | undefined) =>
  right === undefined ? left : left.filter((value) => right.includes(value));

/** `q` and `query` combined: every filter of both must hold. */
const scopeAndFacets = (
  base: Pick<ProjectRunsScope, "projectId" | "viewerUserId" | "actorUserId">,
  query: ListProjectRunsQuery,
  resolved: ResolvedRunsQuery,
): { scope: ProjectRunsScope; facets: ProjectRunsFacetFilter } => {
  const atNode = [
    ...(query.atNode === undefined ? [] : [query.atNode]),
    ...(resolved.facets.atNode ?? []),
  ];
  return {
    scope: {
      ...base,
      q: [
        ...(query.q === undefined ? [] : [query.q]),
        ...(resolved.scope.q ?? []),
      ],
      notQ: resolved.scope.notQ,
      workItemId: bothFilters(
        valuesOf(query.workItemId),
        resolved.scope.workItemId,
      ),
      scheduleId: bothFilters(
        valuesOf(query.scheduleId),
        resolved.scope.scheduleId,
      ),
    },
    facets: {
      ...resolved.facets,
      whatRan: bothFilters(valuesOf(query.whatRan), resolved.facets.whatRan),
      startedBy: bothFilters(
        valuesOf(query.startedBy),
        resolved.facets.startedBy,
      ),
      atNode: atNode.length === 0 ? undefined : atNode,
    },
  };
};

/**
 * A project's Runs list: its pipeline runs and standalone Tasks in `sort`
 * order (most recently updated first by default), with the bucket and
 * per-facet-value counts for the same query.
 * `query` is the Runs query language (`project-runs-query.ts`), ANDed with
 * the structured parameters; its `sort:` wins over `sort`. Parts of it that
 * don't parse or name nothing in the project come back as `problems`.
 * Members and public-project guests may read it; nothing waits on a guest.
 * 404 for an unknown project.
 */
export const listProjectRuns = async (
  projectIdInput: string,
  queryInput: ListProjectRunsQueryInput,
  deps: ListProjectRunsDeps,
): Promise<Result<ProjectRunsPageContract, ResourceNotFoundError>> => {
  const projectId = parseUuidV7(getProjectInputSchema.parse(projectIdInput));
  const query = listProjectRunsQuerySchema.parse(queryInput);
  const project = await deps.projectRepo.load(projectId, deps.dbExecutor);
  if (!project) {
    return Result.err(new ResourceNotFoundError("Project", projectId));
  }
  const grant = deps.userAuthz.requirePermissionOnProject(
    project,
    "executions:read",
  );
  if (
    query.atNode !== undefined &&
    (query.whatRan === undefined || query.whatRan === "task")
  ) {
    throw atNodeNeedsPipeline();
  }
  const resolved =
    query.query === undefined
      ? NO_QUERY
      : await resolveRunsQuery(
          projectId,
          query.query,
          deps.now?.() ?? new Date(),
          deps,
        );
  const sort = resolved.sort ?? query.sort;
  const before = query.before
    ? decodeProjectRunsCursor(query.before, sort)
    : undefined;
  const viewerUserId = grant.membership ? deps.userAuthz.actorId : null;
  const { scope, facets } = scopeAndFacets(
    { projectId, viewerUserId, actorUserId: deps.userAuthz.actorId },
    query,
    resolved,
  );
  const countFilter = {
    ...facets,
    statuses: intersect(projectRunStatusesOf(query.status), resolved.statuses),
    notStatuses: resolved.notStatuses,
  };
  const [keys, groups] = await Promise.all([
    deps.projectRunsReader.listPage(
      scope,
      { ...countFilter, sort, before, limit: query.limit + 1 },
      deps.dbExecutor,
    ),
    deps.projectRunsReader.countGroups(scope, countFilter, deps.dbExecutor),
  ]);
  const page = keys.slice(0, query.limit);
  const last = page.at(-1);
  return Result.ok({
    runs: await hydrateProjectRuns(page, viewerUserId, deps),
    nextCursor:
      keys.length > query.limit && last
        ? encodeProjectRunsCursor({
            sort,
            key: sort.startsWith("created") ? last.createdAt : last.updatedAt,
            id: last.id,
          })
        : null,
    counts: projectRunsCounts(groups, countFilter, grant.membership !== null),
    problems: resolved.problems,
  });
};
