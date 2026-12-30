import type { AnyJsonValue } from "@scarn/core/common/contracts/json";
import type { StartingAutomation } from "@scarn/core/common/contracts/started-by";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { ConversationStatus } from "@scarn/core/conversations/conversation/contracts/conversation-status";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TaskRunStatus } from "@scarn/core/tasks/task-run/contracts/task-run-terms";
import type {
  ProjectRunLookupKind,
  ProjectRunsSort,
  ProjectRunStartedByFilter,
  ProjectRunStatus,
  ProjectRunType,
  ProjectRunWhatRanFilter,
} from "../contracts/project-runs-contracts";

/**
 * What every query reads over: the project's rows, as `viewerUserId` sees
 * them (null for a guest, whom nothing waits on), narrowed by the search and
 * the work item (or its children). `actorUserId` is whoever asks, for the
 * `me` filter.
 */
export type ProjectRunsScope = {
  projectId: UuidV7;
  viewerUserId: UuidV7 | null;
  actorUserId: UuidV7;
  /** Search terms; a row matches when it contains every one. */
  q?: readonly string[] | undefined;
  /** Search terms a row must contain none of. */
  notQ?: readonly string[] | undefined;
  /** Runs on these work items or their children; `notIn` keeps runs with none. */
  workItemId?: ProjectRunsValueFilter<UuidV7> | undefined;
  /** The Tasks these schedules started (their history). */
  scheduleId?: ProjectRunsValueFilter<UuidV7> | undefined;
};

/** Who started a row: a `startedBy` filter value, or a person. */
export type ProjectRunsStarter = ProjectRunStartedByFilter | { userId: UuidV7 };

/**
 * Rows matching any of `in` (an empty `in` matches nothing) and none of
 * `notIn`. A row with no value at all never matches, so `notIn` keeps it.
 * `and` is another filter on the same value that rows must also match (a
 * query's qualifier next to the structured parameter).
 */
export type ProjectRunsValueFilter<T> = {
  in?: readonly T[] | undefined;
  notIn?: readonly T[] | undefined;
  and?: ProjectRunsValueFilter<T> | undefined;
};

/** `from` inclusive, `until` exclusive; either end may be open. */
export type ProjectRunsTimeRange = {
  from?: Date | undefined;
  until?: Date | undefined;
};

/** The facets, ranges and the node a pipeline's runs are at. */
export type ProjectRunsFacetFilter = {
  whatRan?: ProjectRunsValueFilter<ProjectRunWhatRanFilter> | undefined;
  startedBy?: ProjectRunsValueFilter<ProjectRunsStarter> | undefined;
  /** The person who started the run. */
  startedByUserIds?: ProjectRunsValueFilter<UuidV7> | undefined;
  kinds?: ProjectRunsValueFilter<ProjectRunType> | undefined;
  /** A row's `outcome` (error code or fail-end label). */
  outcomes?: ProjectRunsValueFilter<string> | undefined;
  /** True: only rows without a work item; false: only rows with one. */
  noWorkItem?: boolean | undefined;
  updated?: ProjectRunsTimeRange | undefined;
  created?: ProjectRunsTimeRange | undefined;
  /** Only runs with an open visit at any of these nodes. */
  atNode?: readonly string[] | undefined;
};

/**
 * A row's place in the list under `sort`: `key` is the sorted time
 * (`updatedAt` or `createdAt`) at full (microsecond) precision.
 */
export type ProjectRunsCursor = {
  sort: ProjectRunsSort;
  key: string;
  id: UuidV7;
};

export type ProjectRunsPageFilter = ProjectRunsFacetFilter & {
  statuses: readonly ProjectRunStatus[];
  notStatuses?: readonly ProjectRunStatus[] | undefined;
  sort: ProjectRunsSort;
  before?: ProjectRunsCursor | undefined;
  limit: number;
};

/** The filters the counts read: every facet plus the status filter. */
export type ProjectRunsCountFilter = ProjectRunsFacetFilter & {
  /** The statuses allowed; undefined allows every one. */
  statuses?: readonly ProjectRunStatus[] | undefined;
  notStatuses?: readonly ProjectRunStatus[] | undefined;
};

type WorkItemRef = { id: UuidV7; platformKey: string; title: string };

/** One row of a page, with its status as SQL derives it. */
export type ProjectRunKeyRecord = {
  type: ProjectRunType;
  id: UuidV7;
  status: ProjectRunStatus;
  /** The row's outcome as SQL derives it, for the `outcomes` filter. */
  outcome: string | null;
  /** Microsecond-precision ISO time, for the cursor. */
  updatedAt: string;
  /** Microsecond-precision ISO time, for the cursor. */
  createdAt: string;
  /** The pipeline or step definition's name; `Task` otherwise. */
  whatRanName: string;
  workItem: (WorkItemRef & { parent: WorkItemRef | null }) | null;
  /**
   * A waiting pipeline run's waiters (the work item's, then the starter);
   * empty for any other row.
   */
  runWaiterUserIds: UuidV7[];
};

/** How many rows share these facet values and this status. */
export type ProjectRunCountGroup = {
  status: ProjectRunStatus;
  type: ProjectRunType;
  /** The `whatRan` filter value the rows match. */
  whatRanFilter: ProjectRunWhatRanFilter;
  whatRanName: string;
  startedByAutomation: StartingAutomation | null;
  startedByActor: boolean;
  /** The person who started the rows, if one did. */
  startedByUserId: UuidV7 | null;
  /** That person's username; null when unresolved or none did. */
  startedByUsername: string | null;
  /** The rows' outcome (error code or fail-end label), if any. */
  outcome: string | null;
  /** Whether a schedule rule started the rows. */
  scheduled: boolean;
  /** Whether the rows have an open visit at the `atNode` asked for (true when none was). */
  atNode: boolean;
  count: number;
};

export const projectRunsNameKindValues = [
  "pipeline",
  "step",
  "automation",
  "user",
  "workItem",
  "schedule",
] as const;

/**
 * What a Runs query's names stand for: pipeline and step definitions by name,
 * automations by title or key, project members by username, work items by
 * platform key, schedules by key. Every kind also takes an id.
 */
export type ProjectRunsNameKind = (typeof projectRunsNameKindValues)[number];

export type ProjectRunsQueryNames = Partial<
  Record<ProjectRunsNameKind, readonly string[]>
>;

/** By kind, then by lower-cased name: the ids it matched. */
export type ProjectRunsResolvedNames = Record<
  ProjectRunsNameKind,
  ReadonlyMap<string, readonly UuidV7[]>
>;

/** A standalone Task's latest run, with its liveness clocks applied. */
export type ProjectRunLatestTaskRun = {
  status: TaskRunStatus;
  errorJson: AnyJsonValue | null;
};

/** The conversation a Task without a work item holds. */
export type ProjectRunTaskConversation = {
  status: ConversationStatus;
  firstPersonMessage: string | null;
  /**
   * The Task's own latest agent message; for the conversation's latest Task
   * with none (one written before messages carried their run), the
   * conversation's.
   */
  lastAgentMessage: string | null;
};

/** A pipeline definition's run totals. */
export type PipelineRunTotalsRecord = {
  pipelineDefinitionId: UuidV7;
  inProgress: number;
  doneThisWeek: number;
};

/** Live visit counts at one node of a pipeline definition. */
export type PipelineNodeLiveCountRecord = {
  pipelineDefinitionId: UuidV7;
  nodeId: string;
  running: number;
  waiting: number;
  failed: number;
  lanes: number;
};

/**
 * Reads the Runs list: one SQL row set of the project's pipeline runs and
 * standalone Tasks (not owned by a node visit), with each row's
 * status derived in SQL, so filters, counts and paging stay in the database;
 * and the per-kind facts that hydrate one page.
 */
export type ProjectRunsReader = {
  /** In `sort` order (the sorted time, then `id`), at most `limit`. */
  listPage(
    scope: ProjectRunsScope,
    filter: ProjectRunsPageFilter,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectRunKeyRecord[]>;
  /** The row of this kind and id in `scope`, if it is one. */
  findKey(
    scope: ProjectRunsScope,
    kind: ProjectRunLookupKind,
    id: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectRunKeyRecord | null>;
  /**
   * Row counts in `scope` grouped by status and facet values, in one query.
   * Only the filters no facet counts (`updated`, `created`, `noWorkItem`)
   * apply; `atNode` sets each group's `atNode` flag.
   */
  countGroups(
    scope: ProjectRunsScope,
    filter: ProjectRunsCountFilter,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectRunCountGroup[]>;
  /**
   * The ids each name or id stands for in the project, in one query; names
   * that match nothing are absent.
   */
  resolveQueryNames(
    projectId: UuidV7,
    names: ProjectRunsQueryNames,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectRunsResolvedNames>;
  /** The body of each open question on these runs, by visit id. */
  loadOpenQuestionBodies(
    pipelineRunIds: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<Map<UuidV7, string>>;
  /** Each Task's latest run, by Task id; Tasks with none are absent. */
  loadLatestTaskRuns(
    taskIds: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<Map<UuidV7, ProjectRunLatestTaskRun>>;
  /** The conversation of each of these Tasks, by Task id; Tasks with none are absent. */
  loadTaskConversations(
    taskIds: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<Map<UuidV7, ProjectRunTaskConversation>>;
  /**
   * Every pipeline definition of the project with its in-progress runs and
   * runs that succeeded since `since`, plus visit counts per node: open
   * visits of in-progress runs, and uncaught failed visits of in-progress
   * runs or of runs that crashed since `since`. A run waiting on
   * `viewerUserId` is not in progress; null for a guest.
   */
  pipelineLiveCounts(
    projectId: UuidV7,
    since: Date,
    viewerUserId: UuidV7 | null,
    dbExecutor?: DbExecutor,
  ): Promise<{
    pipelines: PipelineRunTotalsRecord[];
    nodes: PipelineNodeLiveCountRecord[];
  }>;
};
