import {
  DEFAULT_PROJECT_RUNS_SORT,
  PROJECT_RUN_STATUS_TABS,
  projectRunsSortValues,
  projectRunStatusValues,
  type ProjectRunStatus,
  type ProjectRunsSort,
} from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-contracts";

/**
 * The Runs query's vocabulary: status buckets, sorts, date values, and one
 * spec per qualifier (its hint, whether it takes several values, and the
 * values it allows or suggests). The help panel and autocomplete read these.
 */

export const runsQueryBucketValues = [
  "needs-you",
  "in-progress",
  "finished",
] as const;

export type RunsQueryBucket = (typeof runsQueryBucketValues)[number];

export const RUNS_QUERY_BUCKET_LABEL: Record<RunsQueryBucket, string> = {
  "needs-you": "Needs you",
  "in-progress": "In progress",
  finished: "Finished",
};

export const runsQueryBucketOf = (status: ProjectRunStatus): RunsQueryBucket =>
  runsQueryBucketValues.find((bucket) =>
    (PROJECT_RUN_STATUS_TABS[bucket] as readonly ProjectRunStatus[]).includes(
      status,
    ),
  ) ?? "finished";

export const runsQuerySortValues = projectRunsSortValues;

export type RunsQuerySort = ProjectRunsSort;

export const DEFAULT_RUNS_QUERY_SORT: RunsQuerySort = DEFAULT_PROJECT_RUNS_SORT;

/** What the Runs tab shows when the URL has no query. */
export const DEFAULT_RUNS_QUERY = "is:in-progress";

export const RUNS_QUERY_ME = "@me";
export const RUNS_QUERY_SCHEDULED = "scheduled";

export type RunsQueryOption = { value: string; hint?: string };

const SORT_OPTIONS: RunsQueryOption[] = [
  { value: "updated-desc", hint: "Recently updated" },
  { value: "updated-asc", hint: "Least recently updated" },
  { value: "created-desc", hint: "Newest" },
  { value: "created-asc", hint: "Oldest" },
];

const DATE_OPTIONS: RunsQueryOption[] = [
  { value: "today", hint: "Since midnight" },
  { value: "24h", hint: "In the last 24 hours" },
  { value: "7d", hint: "In the last 7 days" },
  { value: "30d", hint: "In the last 30 days" },
];

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const UNIT_MS: Record<string, number> = { h: HOUR, d: DAY, w: 7 * DAY };

/** A time range in epoch milliseconds: `from` inclusive, `until` exclusive. */
export type RunsDateRange = { from: number | null; until: number | null };

/**
 * The range a date value selects at `now`, or `null` when it is not a date.
 * Forms: `today`, `24h` / `7d` / `2w` (relative), `YYYY-MM-DD` (that UTC day),
 * each optionally prefixed by `>`, `>=`, `<` or `<=`.
 */
export function parseRunsDate(
  value: string,
  now: number,
): RunsDateRange | null {
  const match = /^(>=|<=|>|<)?(.+)$/.exec(value.trim());
  if (!match) return null;
  const op = match[1];
  const rest = (match[2] ?? "").toLowerCase();
  const relative = /^(\d+)([hdw])$/.exec(rest);
  let at: number;
  let span = 0;
  if (rest === "today") {
    at = Math.floor(now / DAY) * DAY;
  } else if (relative) {
    at = now - Number(relative[1]) * (UNIT_MS[relative[2] ?? "d"] ?? DAY);
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(rest)) {
    at = Date.parse(`${rest}T00:00:00Z`);
    if (
      !Number.isFinite(at) ||
      new Date(at).toISOString().slice(0, 10) !== rest
    ) {
      return null;
    }
    span = DAY;
  } else {
    return null;
  }
  if (!Number.isFinite(at)) return null;
  switch (op) {
    case ">":
      return { from: at + span, until: null };
    case ">=":
      return { from: at, until: null };
    case "<":
      return { from: null, until: at };
    case "<=":
      return { from: null, until: at + span };
    default:
      return span > 0
        ? { from: at, until: at + span }
        : { from: at, until: null };
  }
}

export const runsQueryKeyValues = [
  "is",
  "status",
  "by",
  "pipeline",
  "step",
  "kind",
  "item",
  "node",
  "outcome",
  "updated",
  "created",
  "no",
  "schedule",
  "sort",
] as const;

export type RunsQueryKey = (typeof runsQueryKeyValues)[number];

/** What a caller knows about the project, for completing open values. */
export type RunsQueryVocabulary = {
  pipelines?: readonly (string | RunsQueryOption)[];
  steps?: readonly (string | RunsQueryOption)[];
  people?: readonly (string | RunsQueryOption)[];
  automations?: readonly (string | RunsQueryOption)[];
  items?: readonly (string | RunsQueryOption)[];
  nodes?: readonly (string | RunsQueryOption)[];
  outcomes?: readonly (string | RunsQueryOption)[];
  schedules?: readonly (string | RunsQueryOption)[];
};

export type RunsQueryKeySpec = {
  key: RunsQueryKey;
  hint: string;
  /** Whether commas may list several values. */
  multi: boolean;
  /** Only `values` are allowed; otherwise they are just suggestions. */
  closed: boolean;
  /** The fixed values, listed before any vocabulary. */
  values: readonly RunsQueryOption[];
  /** Which vocabulary lists complete this key, and the hint each gets. */
  vocabulary?: readonly { from: keyof RunsQueryVocabulary; hint?: string }[];
  validate?: (value: string) => boolean;
};

const isDate = (value: string) => parseRunsDate(value, 0) !== null;

export const RUNS_QUERY_KEYS: readonly RunsQueryKeySpec[] = [
  {
    key: "is",
    hint: "needs-you, in-progress or finished",
    multi: true,
    closed: true,
    values: runsQueryBucketValues.map((bucket) => ({
      value: bucket,
      hint: PROJECT_RUN_STATUS_TABS[bucket].join(", "),
    })),
  },
  {
    key: "status",
    hint: "One exact status",
    multi: true,
    closed: true,
    values: projectRunStatusValues.map((status) => ({
      value: status,
      hint: RUNS_QUERY_BUCKET_LABEL[runsQueryBucketOf(status)],
    })),
  },
  {
    key: "by",
    hint: "Who or what started it",
    multi: true,
    closed: false,
    values: [
      { value: RUNS_QUERY_ME, hint: "You" },
      { value: RUNS_QUERY_SCHEDULED, hint: "A schedule" },
    ],
    vocabulary: [
      { from: "people", hint: "person" },
      { from: "automations", hint: "automation" },
    ],
  },
  {
    key: "pipeline",
    hint: "Which pipeline ran",
    multi: true,
    closed: false,
    values: [],
    vocabulary: [{ from: "pipelines" }],
  },
  {
    key: "step",
    hint: "Which single step ran",
    multi: true,
    closed: false,
    values: [],
    vocabulary: [{ from: "steps" }],
  },
  {
    key: "kind",
    hint: "pipeline, step or task",
    multi: true,
    closed: true,
    values: [
      { value: "pipeline", hint: "Pipeline runs" },
      { value: "step", hint: "A step started on its own" },
      { value: "task", hint: "Tasks you asked for" },
    ],
  },
  {
    key: "item",
    hint: "Work item key",
    multi: true,
    closed: false,
    values: [],
    vocabulary: [{ from: "items" }],
  },
  {
    key: "node",
    hint: "Node a pipeline run is at now (with one pipeline:)",
    multi: true,
    closed: false,
    values: [],
    vocabulary: [{ from: "nodes" }],
  },
  {
    key: "outcome",
    hint: "Error code a run finished with",
    multi: true,
    closed: false,
    values: [],
    vocabulary: [{ from: "outcomes" }],
  },
  {
    key: "updated",
    hint: "today, 7d, >2026-12-20",
    multi: false,
    closed: false,
    values: DATE_OPTIONS,
    validate: isDate,
  },
  {
    key: "created",
    hint: "today, 7d, >2026-12-20",
    multi: false,
    closed: false,
    values: DATE_OPTIONS,
    validate: isDate,
  },
  {
    key: "no",
    hint: "Missing a field",
    multi: false,
    closed: true,
    values: [{ value: "item", hint: "Runs without a work item" }],
  },
  {
    key: "schedule",
    hint: "Tasks a schedule started",
    multi: true,
    closed: false,
    values: [],
    vocabulary: [{ from: "schedules" }],
  },
  {
    key: "sort",
    hint: "Order of the list",
    multi: false,
    closed: true,
    values: SORT_OPTIONS,
  },
];

export const runsQueryKeySpecOf = (
  key: string | null,
): RunsQueryKeySpec | undefined =>
  key === null ? undefined : RUNS_QUERY_KEYS.find((spec) => spec.key === key);
