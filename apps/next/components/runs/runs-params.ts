import { projectSubPath } from "@/app/(protected)/projects/_lib/project-routing";
import {
  MAX_PROJECT_RUNS_QUERY_LENGTH,
  PROJECT_RUN_STATUS_TABS,
  projectRunStatusValues,
  type ProjectRunStatus,
} from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-contracts";
import {
  DEFAULT_RUNS_QUERY,
  RUNS_QUERY_ME,
  RUNS_QUERY_SCHEDULED,
} from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-query";
import { quoteValue } from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-query-edit";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";

/**
 * The Runs list's state, held in the URL so every view is linkable and Back
 * works: `?q=<runs query>&cursor=<page cursor>`. Without `q` the list shows
 * {@link DEFAULT_RUNS_QUERY}; `?q=` (empty) shows every run.
 *
 * Old links used one parameter per filter (`?status&whatRan&by&item&schedule&at`,
 * with `q` as free text). When any of those is present, the whole URL is read
 * as a legacy one: the filters become qualifiers and `q` becomes free text
 * after them. A `q` on its own is always a query.
 */
export type RunsNav = { q: string; cursor?: string };

const LEGACY_RUNS_KEYS = [
  "status",
  "whatRan",
  "by",
  "item",
  "schedule",
  "at",
] as const;

/** The old `?whatRan=chat` link; chats are Tasks now. */
const LEGACY_CHAT_WHAT_RAN = "chat";

type SearchParamsLike = Pick<URLSearchParams, "get" | "has">;

const textOf = (raw: string | null): string | undefined => {
  const trimmed = raw?.trim();
  return trimmed ? trimmed : undefined;
};

const isUuid = (value: string) => uuidV7Schema.safeParse(value).success;

const isStatus = (value: string): value is ProjectRunStatus =>
  (projectRunStatusValues as readonly string[]).includes(value);

/** Whether the URL uses the old one-parameter-per-filter form. */
export const hasLegacyRunsParams = (searchParams: SearchParamsLike): boolean =>
  LEGACY_RUNS_KEYS.some((key) => searchParams.has(key));

function legacyStatusPart(raw: string | undefined): string | null {
  if (raw === "all") return null;
  if (raw === "open") return "is:in-progress";
  if (raw !== undefined && Object.hasOwn(PROJECT_RUN_STATUS_TABS, raw)) {
    return `is:${raw}`;
  }
  if (raw !== undefined && isStatus(raw)) return `status:${raw}`;
  return DEFAULT_RUNS_QUERY;
}

function legacyByPart(raw: string | undefined): string | null {
  if (raw === "me") return `by:${RUNS_QUERY_ME}`;
  if (raw === "scheduled") return `by:${RUNS_QUERY_SCHEDULED}`;
  return raw !== undefined && isUuid(raw) ? `by:${raw}` : null;
}

/** Legacy free text, quoted so it stays one bare word. */
const legacyFreeText = (raw: string): string =>
  /^[^\s",:-][^\s",:]*$/.test(raw) ? raw : `"${raw.replace(/"/g, "")}"`;

/** The query an old `?status&whatRan&by&item&schedule&at&q` URL meant. */
export function legacyRunsQuery(searchParams: SearchParamsLike): string {
  const whatRan = textOf(searchParams.get("whatRan"));
  const by = textOf(searchParams.get("by"));
  const item = textOf(searchParams.get("item"));
  const schedule = textOf(searchParams.get("schedule"));
  const at = textOf(searchParams.get("at"));
  const text = textOf(searchParams.get("q"));
  const pipeline = whatRan !== undefined && isUuid(whatRan) ? whatRan : null;
  const parts = [
    legacyStatusPart(textOf(searchParams.get("status"))),
    pipeline !== null ? `pipeline:${pipeline}` : null,
    whatRan === "task" || whatRan === LEGACY_CHAT_WHAT_RAN ? "kind:task" : null,
    pipeline !== null && at !== undefined ? `node:${quoteValue(at)}` : null,
    legacyByPart(by),
    item !== undefined ? `item:${quoteValue(item)}` : null,
    schedule !== undefined ? `schedule:${quoteValue(schedule)}` : null,
    text !== undefined ? legacyFreeText(text) : null,
  ];
  return parts.filter((part) => part !== null).join(" ");
}

export function parseRunsNav(searchParams: SearchParamsLike): RunsNav {
  const q = hasLegacyRunsParams(searchParams)
    ? legacyRunsQuery(searchParams)
    : (searchParams.get("q")?.trim() ?? DEFAULT_RUNS_QUERY);
  const nav: RunsNav = { q: q.slice(0, MAX_PROJECT_RUNS_QUERY_LENGTH) };
  const cursor = textOf(searchParams.get("cursor"));
  if (cursor !== undefined) nav.cursor = cursor;
  return nav;
}

/** Encodes a query value, keeping `:`, `@`, `,` and spaces (as `+`) readable. */
const encodeQuery = (value: string): string =>
  encodeURIComponent(value)
    .replace(/%20/g, "+")
    .replace(/%3A/gi, ":")
    .replace(/%40/g, "@")
    .replace(/%2C/gi, ",");

/** The search string (without `?`) for `nav`; the default query is left out. */
export function runsNavSearch(nav: RunsNav): string {
  const parts: string[] = [];
  if (nav.q !== DEFAULT_RUNS_QUERY) parts.push(`q=${encodeQuery(nav.q)}`);
  if (nav.cursor !== undefined) {
    parts.push(`cursor=${encodeURIComponent(nav.cursor)}`);
  }
  return parts.join("&");
}

/** The URL for `nav` under `pathname`. */
export function runsNavHref(pathname: string, nav: RunsNav): string {
  const search = runsNavSearch(nav);
  return search.length > 0 ? `${pathname}?${search}` : pathname;
}

/** A project's Runs list showing `query`. */
export const runsHref = (
  username: string,
  projectSlug: string,
  query: string = DEFAULT_RUNS_QUERY,
): string =>
  runsNavHref(projectSubPath(username, projectSlug, "runs"), { q: query });

/** The `GET /projects/:pid/runs` parameters for `nav`. */
export type RunsQuery = { query: string; before?: string };

export function runsQueryOf(nav: RunsNav): RunsQuery {
  return nav.cursor === undefined
    ? { query: nav.q }
    : { query: nav.q, before: nav.cursor };
}

/** A stable key for a query, for effects that refetch when it changes. */
export const runsQueryKey = (query: RunsQuery): string =>
  JSON.stringify(Object.entries(query).sort(([a], [b]) => a.localeCompare(b)));

export const runsQueryFromKey = (key: string): RunsQuery =>
  Object.fromEntries(JSON.parse(key) as [string, string][]) as RunsQuery;
