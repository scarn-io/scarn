import type { ProjectFileContract } from "@scarn/api/frontend-contracts";

/**
 * Where Settings → Files is looking, kept in the URL. Project files are
 * addressed by `?path=`. `/runs` is addressed by ids, because its folder
 * names (pipeline keys, run start times, Task names) are display names that
 * change or repeat: `?path=/runs&pipeline=<graphId>&run=<pipelineRunId>&
 * step=<nodeKey>&folder=/a/b`, or `pipeline=other&task=<taskId>&
 * taskRun=<taskRunId>&folder=/a/b` for Task runs outside a pipeline run.
 * Each id needs the ones above it; anything past a missing one is dropped.
 * `?q=` searches the whole project, both areas, wherever you are.
 */

export const RUNS_PATH = "/runs";
export const RUNS_OTHER = "other";
/** The folder name `/runs` gives Task runs outside a pipeline run. */
export const RUNS_OTHER_FOLDER_NAME = "Other";
export const FILES_PAGE_SIZE = 100;

export type FilesSort = "name" | "modified";
export type FileKind = ProjectFileContract["kind"];

export const FILE_KINDS: readonly FileKind[] = [
  "generic",
  "image",
  "video",
  "playwright-trace",
];

export type RunsLocation = {
  area: "runs";
  pipeline: string | null;
  run: string | null;
  step: string | null;
  task: string | null;
  taskRun: string | null;
  folder: string;
};

export type FilesLocation = { area: "project"; path: string } | RunsLocation;

export type FilesView = {
  location: FilesLocation;
  sort: FilesSort;
  q: string;
  kind: FileKind | null;
};

export type FilesSearchParams = Record<string, string | string[] | undefined>;

const ROOT_RUNS: RunsLocation = {
  area: "runs",
  pipeline: null,
  run: null,
  step: null,
  task: null,
  taskRun: null,
  folder: "/",
};

const single = (params: FilesSearchParams, key: string): string | null => {
  const value = params[key];
  const first = Array.isArray(value) ? value[0] : value;
  return first === undefined || first === "" ? null : first;
};

/** `/a//b/` → `/a/b`; anything empty → `/`. */
export const normalizeFolderPath = (value: string | null): string => {
  const segments = (value ?? "").split("/").filter((segment) => segment);
  return segments.length === 0 ? "/" : `/${segments.join("/")}`;
};

const isRunsPath = (path: string) =>
  path === RUNS_PATH || path.startsWith(`${RUNS_PATH}/`);

const parseRunsLocation = (params: FilesSearchParams): RunsLocation => {
  const pipeline = single(params, "pipeline");
  if (pipeline === null) return ROOT_RUNS;
  const folder = normalizeFolderPath(single(params, "folder"));
  if (pipeline === RUNS_OTHER) {
    const task = single(params, "task");
    const taskRun = task === null ? null : single(params, "taskRun");
    return {
      ...ROOT_RUNS,
      pipeline,
      task,
      taskRun,
      folder: taskRun === null ? "/" : folder,
    };
  }
  const run = single(params, "run");
  const step = run === null ? null : single(params, "step");
  return {
    ...ROOT_RUNS,
    pipeline,
    run,
    step,
    folder: step === null ? "/" : folder,
  };
};

export const defaultSortFor = (location: FilesLocation): FilesSort =>
  location.area === "runs" ? "modified" : "name";

export const parseFilesView = (params: FilesSearchParams): FilesView => {
  const path = normalizeFolderPath(single(params, "path"));
  const location: FilesLocation = isRunsPath(path)
    ? parseRunsLocation(params)
    : { area: "project", path };
  const sort = single(params, "sort");
  const kind = single(params, "kind");
  const q = single(params, "q")?.trim() ?? "";
  return {
    location,
    sort:
      sort === "name" || sort === "modified" ? sort : defaultSortFor(location),
    q,
    kind:
      location.area === "project" &&
      q === "" &&
      FILE_KINDS.includes(kind as FileKind)
        ? (kind as FileKind)
        : null,
  };
};

/** The query string for a view, leaving out defaults. */
export const filesViewQuery = (view: FilesView): string => {
  const query = new URLSearchParams();
  const { location } = view;
  if (location.area === "project") {
    if (location.path !== "/") query.set("path", location.path);
  } else {
    query.set("path", RUNS_PATH);
    const ids = [
      ["pipeline", location.pipeline],
      ["run", location.run],
      ["step", location.step],
      ["task", location.task],
      ["taskRun", location.taskRun],
    ] as const;
    for (const [key, value] of ids) {
      if (value !== null) query.set(key, value);
    }
    if (location.folder !== "/") query.set("folder", location.folder);
  }
  if (view.sort !== defaultSortFor(location)) query.set("sort", view.sort);
  if (view.q) query.set("q", view.q);
  if (view.kind) query.set("kind", view.kind);
  return query.toString();
};

export const filesViewHref = (basePath: string, view: FilesView): string => {
  const query = filesViewQuery(view);
  return query ? `${basePath}?${query}` : basePath;
};

/**
 * The view of another folder: the sort carries over within the same area,
 * the search and kind filter do not.
 */
export const viewAt = (
  from: FilesView,
  location: FilesLocation,
): FilesView => ({
  location,
  sort:
    from.location.area === location.area ? from.sort : defaultSortFor(location),
  q: "",
  kind: null,
});

export const runsRootLocation = (): RunsLocation => ROOT_RUNS;

/** The `GET .../files` query for a project folder view. */
export const projectFilesQuery = (view: FilesView) => ({
  folder: view.location.area === "project" ? view.location.path : "/",
  sort: view.sort,
  limit: FILES_PAGE_SIZE,
  ...(view.kind ? { kind: view.kind } : {}),
});

/** The shortest search the API takes. */
export const FILES_SEARCH_MIN_LENGTH = 2;

/** The `GET .../files/search` query for a view with a search. */
export const filesSearchQuery = (view: FilesView) => ({
  q: view.q,
  limit: FILES_PAGE_SIZE,
});

export type RunOutputsQuery = {
  pipelineGraphId?: string;
  pipelineRunId?: string;
  nodeKey?: string;
  taskId?: string;
  taskRunId?: string;
  folder?: string;
};

/** The `GET .../run-outputs` query for a `/runs` location. */
export const runOutputsQuery = (location: RunsLocation): RunOutputsQuery => {
  const hasFolder = location.step !== null || location.taskRun !== null;
  return {
    ...(location.pipeline === null
      ? {}
      : { pipelineGraphId: location.pipeline }),
    ...(location.run === null ? {} : { pipelineRunId: location.run }),
    ...(location.step === null ? {} : { nodeKey: location.step }),
    ...(location.task === null ? {} : { taskId: location.task }),
    ...(location.taskRun === null ? {} : { taskRunId: location.taskRun }),
    ...(hasFolder && location.folder !== "/"
      ? { folder: location.folder }
      : {}),
  };
};

const pad = (value: number) => String(value).padStart(2, "0");

/**
 * A run folder's name in the viewer's time zone, `YYYY-MM-DD HH:mm · abcd`.
 * The API's `name` is the same in UTC.
 */
export const formatRunFolderName = (
  startedAt: string,
  shortId: string,
): string => {
  const date = new Date(startedAt);
  if (Number.isNaN(date.getTime())) return shortId;
  const day = `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return `${day} ${pad(date.getHours())}:${pad(date.getMinutes())} · ${shortId}`;
};
