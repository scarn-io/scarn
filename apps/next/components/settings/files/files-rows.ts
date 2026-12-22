import type {
  FilesSearchHitContract,
  ProjectFolderEntryContract,
  RunOutputsEntryContract,
} from "@scarn/api/frontend-contracts";
import { formatBytes, formatCount } from "../usage-metric";
import {
  RUNS_OTHER,
  RUNS_OTHER_FOLDER_NAME,
  RUNS_PATH,
  formatRunFolderName,
  runsRootLocation,
  type FileKind,
  type FilesLocation,
  type RunsLocation,
} from "./files-location";

/** A search hit's full path, linking to the folder it is in. */
/** A search hit's full path, and for a content match the text around it. */
export type FilesRowDetail = {
  path: string;
  folder: FilesLocation;
  snippet?: string;
};

/**
 * One row of the Files table, the same shape for project files and run
 * outputs. A folder row opens `location`; a file row carries its `entry`,
 * for whoever opens it. Search hits add a `detail` line.
 */
export type FilesRow = {
  key: string;
  name: string;
  detail?: FilesRowDetail;
  updatedAt: string | null;
  size: string;
  kind: string;
  modifiedBy: string;
  expiresAt: string | null;
  expired: boolean;
} & (
  | { type: "folder"; location: FilesLocation }
  | {
      type: "file";
      entry:
        | Extract<ProjectFolderEntryContract, { type: "file" }>
        | Extract<RunOutputsEntryContract, { type: "output" }>;
    }
);

/** Usernames by user id, for "Modified by". */
export type Writers = Record<string, string | null>;

const KIND_LABELS: Record<FileKind, string> = {
  generic: "File",
  image: "Image",
  video: "Video",
  "playwright-trace": "Playwright trace",
};

export const kindLabel = (kind: FileKind): string => KIND_LABELS[kind];

const NONE = "—";

const plural = (count: number, noun: string) =>
  `${formatCount(count)} ${noun}${count === 1 ? "" : "s"}`;

const folderBase = {
  type: "folder" as const,
  kind: "Folder",
  modifiedBy: NONE,
  expiresAt: null,
  expired: false,
};

export const writerLabel = (
  file: { updatedByUserId: string | null; updatedByTaskRunId: string | null },
  writers: Writers,
): string => {
  if (file.updatedByUserId !== null) {
    return writers[file.updatedByUserId] ?? "a former member";
  }
  if (file.updatedByTaskRunId !== null) return "a Task run";
  return NONE;
};

/** The `runs` folder, first at the root of Files. */
export const runsFolderRow = (updatedAt: string | null): FilesRow => ({
  ...folderBase,
  key: "runs",
  name: "runs",
  updatedAt,
  size: NONE,
  location: runsRootLocation(),
});

export const projectEntryRow = (
  entry: ProjectFolderEntryContract,
  writers: Writers,
): FilesRow =>
  entry.type === "folder"
    ? {
        ...folderBase,
        key: `folder:${entry.path}`,
        name: entry.name,
        updatedAt: entry.updatedAt,
        size: `${formatBytes(entry.sizeBytes)} · ${plural(entry.fileCount, "file")}`,
        location: { area: "project", path: entry.path },
      }
    : {
        type: "file",
        key: `file:${entry.id}`,
        name: entry.name,
        updatedAt: entry.updatedAt,
        size: formatBytes(entry.sizeBytes),
        kind: kindLabel(entry.kind),
        modifiedBy: writerLabel(entry, writers),
        expiresAt: null,
        expired: false,
        entry,
      };

const childLocation = (
  at: RunsLocation,
  entry: Exclude<RunOutputsEntryContract, { type: "output" }>,
): RunsLocation => {
  switch (entry.type) {
    case "pipeline":
      return { ...at, pipeline: entry.pipelineGraphId };
    case "other":
      return { ...at, pipeline: RUNS_OTHER };
    case "pipelineRun":
      return { ...at, run: entry.pipelineRunId };
    case "step":
      return { ...at, step: entry.nodeKey };
    case "task":
      return { ...at, task: entry.taskId };
    case "taskRun":
      return { ...at, taskRun: entry.taskRunId };
    case "folder":
      return { ...at, folder: entry.path };
  }
};

const runsFolderKey = (
  entry: Exclude<RunOutputsEntryContract, { type: "output" }>,
): string => {
  switch (entry.type) {
    case "pipeline":
      return entry.pipelineGraphId;
    case "other":
      return RUNS_OTHER;
    case "pipelineRun":
      return entry.pipelineRunId;
    case "step":
      return entry.nodeKey;
    case "task":
      return entry.taskId;
    case "taskRun":
      return entry.taskRunId;
    case "folder":
      return entry.path;
  }
};

const runsFolderName = (
  entry: Exclude<RunOutputsEntryContract, { type: "output" }>,
): string =>
  entry.type === "pipelineRun" || entry.type === "taskRun"
    ? formatRunFolderName(entry.startedAt, entry.shortId)
    : entry.name;

export const runOutputsEntryRow = (
  at: RunsLocation,
  entry: RunOutputsEntryContract,
): FilesRow =>
  entry.type === "output"
    ? {
        type: "file",
        key: `output:${entry.artifactId}`,
        name: entry.name,
        updatedAt: entry.updatedAt,
        size: entry.sizeBytes === null ? NONE : formatBytes(entry.sizeBytes),
        kind: kindLabel(entry.kind),
        modifiedBy: "a Task run",
        expiresAt: entry.expiresAt,
        expired: entry.expired,
        entry,
      }
    : {
        ...folderBase,
        key: `${entry.type}:${runsFolderKey(entry)}`,
        name: runsFolderName(entry),
        updatedAt: entry.updatedAt,
        size: plural(entry.outputCount, "output"),
        location: childLocation(at, entry),
      };

type SearchHit<Area extends FilesSearchHitContract["area"]> = Extract<
  FilesSearchHitContract,
  { area: Area }
>;

const parentFolder = (path: string): string => {
  const slash = path.lastIndexOf("/");
  return slash <= 0 ? "/" : path.slice(0, slash);
};

/** A run output's path under `/runs`, its run folder in local time. */
export const runsPathOf = (hit: SearchHit<"runs">): string => {
  const { place } = hit;
  const run = formatRunFolderName(place.runStartedAt, place.runShortId);
  const folders =
    place.kind === "step"
      ? [place.pipelineName, run, place.nodeKey]
      : [RUNS_OTHER_FOLDER_NAME, place.taskName, run];
  return [RUNS_PATH, ...folders, hit.relativeStorePath].join("/");
};

const runsHitFolder = (hit: SearchHit<"runs">): RunsLocation => ({
  ...runsRootLocation(),
  pipeline: hit.location.pipelineGraphId,
  run: hit.location.pipelineRunId ?? null,
  step: hit.location.nodeKey ?? null,
  task: hit.location.taskId ?? null,
  taskRun: hit.location.taskRunId ?? null,
  folder: hit.location.folder,
});

/** A search hit, with its full path (and any content snippet) as the detail. */
export const searchHitRow = (
  hit: FilesSearchHitContract,
  writers: Writers,
): FilesRow => {
  if (hit.area === "files") {
    return {
      ...projectEntryRow(hit, writers),
      detail: {
        path: hit.path,
        folder: { area: "project", path: parentFolder(hit.path) },
        ...(hit.match.in === "content" ? { snippet: hit.match.snippet } : {}),
      },
    };
  }
  const folder = runsHitFolder(hit);
  return {
    ...runOutputsEntryRow(folder, hit),
    detail: { path: runsPathOf(hit), folder },
  };
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** "expires in 3 days", "expires today", or "Expired". */
export const expiryLabel = (
  expiresAt: string,
  expired: boolean,
  now: number = Date.now(),
): string => {
  if (expired) return "Expired";
  const days = Math.floor((new Date(expiresAt).getTime() - now) / MS_PER_DAY);
  if (days < 1) return "expires today";
  return `expires in ${String(days)} day${days === 1 ? "" : "s"}`;
};
