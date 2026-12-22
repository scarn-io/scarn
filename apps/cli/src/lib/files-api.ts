import type {
  createScarnClient,
  GetApiProjectsByProjectIdRunOutputsResponse,
} from "@scarn/sdk/client";
import { describeApiError } from "./cli-api-client";
import { CliError, type CliErrorCode } from "./cli-error";
import {
  formatFilesRefusal,
  type FileEntryView,
  type FilesErrorBody,
  type RunEntryView,
} from "./files-format";

/**
 * How `scarn files` reaches the API: turning a result into its data or a
 * {@link CliError}, normalizing paths, following pages, and resolving a
 * `/runs/...` path of display names (or ids) to the ids each level of
 * `GET .../run-outputs` is addressed by.
 */

export type ScarnClient = ReturnType<typeof createScarnClient>;

type ApiResult<T> =
  { data: T; error: undefined } | { data: undefined; error: FilesErrorBody };

export const RUNS_ROOT = "/runs";

/** How many entries `ls` gathers before it stops following pages. */
export const MAX_LISTED_ENTRIES = 2000;

const MAX_RESOLVE_PAGES = 50;

function errorCode(body: FilesErrorBody): CliErrorCode {
  if (body.code === "FILES_NOT_FOUND") return "file_not_found";
  const refused =
    body.status === 402 ||
    body.status === 409 ||
    body.status === 413 ||
    body.status === 422;
  return refused ? "file_write_refused" : "files_request_failed";
}

export function failure(what: string, body: FilesErrorBody): CliError {
  const summary = `Could not ${what}: ${describeApiError(body)}`;
  return new CliError(
    errorCode(body),
    [summary, ...formatFilesRefusal(body)].join("\n"),
  );
}

export function unwrap<T>(what: string, result: ApiResult<T>): T {
  if (result.error === undefined) return result.data;
  throw failure(what, result.error);
}

/** True when a create-only write (`ifRevision: 0`) found a file in its way. */
export function isAlreadyExists(body: FilesErrorBody): boolean {
  return (
    body.code === "FILES_ALREADY_EXISTS" ||
    (body.code === "FILES_REVISION_CONFLICT" && body.meta?.["expected"] === 0)
  );
}

/** `docs/`, `/docs/`, `/docs` → `/docs`; empty or `/` → `/`. */
export function normalizeFilesPath(value: string | undefined): string {
  const trimmed = (value ?? "").trim().replace(/\/+$/, "");
  if (trimmed === "") return "/";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

export const isRunsPath = (path: string): boolean =>
  path === RUNS_ROOT || path.startsWith(`${RUNS_ROOT}/`);

/** The segments below `/runs`: `/runs/a/b` → `["a", "b"]`. */
export const runsSegments = (path: string): string[] =>
  path === RUNS_ROOT
    ? []
    : path
        .slice(RUNS_ROOT.length + 1)
        .split("/")
        .filter((segment) => segment !== "");

export type FilesSort = "name" | "modified";

interface Page<T> {
  items: T[];
  nextAfter: string | null;
}

/** Follows `nextAfter` until the last page or `max` items. */
export async function collectPages<T>(
  fetchPage: (after: string | undefined) => Promise<Page<T>>,
  max: number,
): Promise<{ items: T[]; truncated: boolean }> {
  const items: T[] = [];
  let after: string | undefined;
  for (;;) {
    const page = await fetchPage(after);
    items.push(...page.items);
    if (page.nextAfter === null) return { items, truncated: false };
    if (items.length >= max) {
      return { items: items.slice(0, max), truncated: true };
    }
    after = page.nextAfter;
  }
}

export async function listFolder(
  client: ScarnClient,
  projectId: string,
  folder: string,
  sort: FilesSort | undefined,
): Promise<{ items: FileEntryView[]; truncated: boolean }> {
  return collectPages(
    async (after) =>
      unwrap(
        `list ${folder}`,
        await client.projectFiles.listProjectFiles({
          path: { projectId },
          query: { folder, sort, after },
        }),
      ),
    MAX_LISTED_ENTRIES,
  );
}

/** The ids one `/runs` level is listed by. */
export interface RunLevelQuery {
  pipelineGraphId?: string;
  pipelineRunId?: string;
  nodeKey?: string;
  taskId?: string;
  taskRunId?: string;
  folder?: string;
}

type RunItem = GetApiProjectsByProjectIdRunOutputsResponse["items"][number];

export async function listRunLevel(
  client: ScarnClient,
  projectId: string,
  query: RunLevelQuery,
  options: { sort?: FilesSort | undefined; max: number; what: string },
): Promise<{ items: RunItem[]; truncated: boolean }> {
  return collectPages(
    async (after) =>
      unwrap(
        `list ${options.what}`,
        await client.projectFiles.listProjectRunOutputs({
          path: { projectId },
          query: { ...query, sort: options.sort, after },
        }),
      ),
    options.max,
  );
}

/** The names and ids a segment may name an item by, for each level. */
function aliases(item: RunItem): string[] {
  switch (item.type) {
    case "pipeline":
      return [item.name, item.pipelineGraphId, item.key];
    case "other":
      return [item.name, "other"];
    case "pipelineRun":
      return [item.name, item.pipelineRunId, item.shortId];
    case "step":
      return [item.name, item.nodeKey];
    case "task":
      return [item.name, item.taskId];
    case "taskRun":
      return [item.name, item.taskRunId, item.shortId];
    default:
      return [item.name];
  }
}

function pick(
  items: readonly RunItem[],
  segment: string,
  where: string,
): RunItem {
  const exact = items.filter((item) => item.name === segment);
  const matches =
    exact.length > 0
      ? exact
      : items.filter((item) => aliases(item).includes(segment));
  const [match, ...others] = matches;
  if (match === undefined) {
    throw new CliError(
      "file_not_found",
      `Nothing named ${JSON.stringify(segment)} in ${where}. Run \`scarn files ls "${where}"\` to see what's there.`,
    );
  }
  if (others.length > 0) {
    throw new CliError(
      "invalid_usage",
      `${JSON.stringify(segment)} matches ${String(matches.length)} entries in ${where}; use the full name or an id.`,
    );
  }
  return match;
}

function descend(query: RunLevelQuery, item: RunItem): RunLevelQuery {
  switch (item.type) {
    case "pipeline":
      return { pipelineGraphId: item.pipelineGraphId };
    case "other":
      return { pipelineGraphId: "other" };
    case "pipelineRun":
      return { ...query, pipelineRunId: item.pipelineRunId };
    case "step":
      return { ...query, nodeKey: item.nodeKey };
    case "task":
      return { ...query, taskId: item.taskId };
    case "taskRun":
      return { ...query, taskRunId: item.taskRunId };
    default:
      throw new CliError(
        "invalid_usage",
        `${JSON.stringify(item.name)} is not a folder.`,
      );
  }
}

/** True once the query reaches a run's outputs, where folders are paths. */
const atOutputs = (query: RunLevelQuery) =>
  query.nodeKey !== undefined || query.taskRunId !== undefined;

/**
 * Walks `/runs/<segments>` level by level, listing each one and picking the
 * item whose name (or id) matches the segment. Below a step or a Task run
 * the rest of the segments form the `folder`.
 */
export async function resolveRunLevel(
  client: ScarnClient,
  projectId: string,
  segments: readonly string[],
): Promise<RunLevelQuery> {
  let query: RunLevelQuery = {};
  let where = RUNS_ROOT;
  for (const [index, segment] of segments.entries()) {
    if (atOutputs(query)) {
      return { ...query, folder: `/${segments.slice(index).join("/")}` };
    }
    const { items } = await listRunLevel(client, projectId, query, {
      max: MAX_RESOLVE_PAGES * 200,
      what: where,
    });
    query = descend(query, pick(items, segment, where));
    where = `${where}/${segment}`;
  }
  return query;
}

/** The output at `/runs/.../<name>`, found by listing its folder. */
export async function resolveRunOutput(
  client: ScarnClient,
  projectId: string,
  segments: readonly string[],
): Promise<RunEntryView & { type: "output" }> {
  const name = segments.at(-1);
  const parentSegments = segments.slice(0, -1);
  const parent = await resolveRunLevel(client, projectId, parentSegments);
  const where = [RUNS_ROOT, ...parentSegments].join("/");
  if (name === undefined || !atOutputs(parent)) {
    throw new CliError(
      "invalid_usage",
      `${[RUNS_ROOT, ...segments].join("/")} is a folder, not an output.`,
    );
  }
  const { items } = await listRunLevel(client, projectId, parent, {
    max: MAX_RESOLVE_PAGES * 200,
    what: where,
  });
  const match = pick(items, name, where);
  if (match.type !== "output") {
    throw new CliError(
      "invalid_usage",
      `${where}/${name} is a folder, not an output.`,
    );
  }
  return match;
}
