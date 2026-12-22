import type { RunOutputsEntryContract } from "@scarn/api/frontend-contracts";
import {
  RUNS_OTHER,
  RUNS_OTHER_FOLDER_NAME,
  formatRunFolderName,
  runsRootLocation,
  viewAt,
  type FilesLocation,
  type FilesView,
  type RunOutputsQuery,
  type RunsLocation,
} from "./files-location";

/** Display names of the ids in a `/runs` location, for its breadcrumb. */
export type RunsLabels = {
  pipeline?: string;
  run?: string;
  task?: string;
  taskRun?: string;
};

export type FilesCrumb = { label: string; view: FilesView };

type ListLevel = (query: RunOutputsQuery) => Promise<RunOutputsEntryContract[]>;

const shortIdOf = (id: string) => id.slice(-4);

const findLabel = async (
  list: ListLevel,
  query: RunOutputsQuery,
  label: (entry: RunOutputsEntryContract) => string | null,
): Promise<string | undefined> => {
  try {
    for (const entry of await list(query)) {
      const found = label(entry);
      if (found !== null) return found;
    }
  } catch {
    return undefined;
  }
  return undefined;
};

/**
 * Looks up the names of a `/runs` location's ids by listing the level above
 * each one. An id the first page of its parent doesn't show keeps a short
 * form of itself.
 */
export const resolveRunsLabels = async (
  location: RunsLocation,
  list: ListLevel,
): Promise<RunsLabels> => {
  const { pipeline, run, task, taskRun } = location;
  const [pipelineName, runName, taskName, taskRunName] = await Promise.all([
    pipeline === null || pipeline === RUNS_OTHER
      ? undefined
      : findLabel(list, {}, (entry) =>
          entry.type === "pipeline" && entry.pipelineGraphId === pipeline
            ? entry.name
            : null,
        ),
    pipeline === null || run === null
      ? undefined
      : findLabel(list, { pipelineGraphId: pipeline }, (entry) =>
          entry.type === "pipelineRun" && entry.pipelineRunId === run
            ? formatRunFolderName(entry.startedAt, entry.shortId)
            : null,
        ),
    task === null
      ? undefined
      : findLabel(list, { pipelineGraphId: RUNS_OTHER }, (entry) =>
          entry.type === "task" && entry.taskId === task ? entry.name : null,
        ),
    task === null || taskRun === null
      ? undefined
      : findLabel(
          list,
          { pipelineGraphId: RUNS_OTHER, taskId: task },
          (entry) =>
            entry.type === "taskRun" && entry.taskRunId === taskRun
              ? formatRunFolderName(entry.startedAt, entry.shortId)
              : null,
        ),
  ]);
  return {
    ...(pipelineName === undefined ? {} : { pipeline: pipelineName }),
    ...(runName === undefined ? {} : { run: runName }),
    ...(taskName === undefined ? {} : { task: taskName }),
    ...(taskRunName === undefined ? {} : { taskRun: taskRunName }),
  };
};

const folderSegments = (path: string) =>
  path.split("/").filter((segment) => segment);

const folderCrumbs = (
  view: FilesView,
  path: string,
  at: (folder: string) => FilesLocation,
): FilesCrumb[] =>
  folderSegments(path).map((segment, index, segments) => ({
    label: segment,
    view: viewAt(view, at(`/${segments.slice(0, index + 1).join("/")}`)),
  }));

const runsCrumbs = (
  view: FilesView,
  location: RunsLocation,
  labels: RunsLabels,
): FilesCrumb[] => {
  const root = runsRootLocation();
  const crumbs: FilesCrumb[] = [{ label: "runs", view: viewAt(view, root) }];
  const push = (label: string, at: RunsLocation) => {
    crumbs.push({ label, view: viewAt(view, at) });
  };
  const { pipeline, run, step, task, taskRun } = location;
  if (pipeline === null) return crumbs;
  const atPipeline = { ...root, pipeline };
  if (pipeline === RUNS_OTHER) {
    push(RUNS_OTHER_FOLDER_NAME, atPipeline);
    if (task === null) return crumbs;
    const atTask = { ...atPipeline, task };
    push(labels.task ?? shortIdOf(task), atTask);
    if (taskRun === null) return crumbs;
    const atRun = { ...atTask, taskRun };
    push(labels.taskRun ?? shortIdOf(taskRun), atRun);
    return [
      ...crumbs,
      ...folderCrumbs(view, location.folder, (folder) => ({
        ...atRun,
        folder,
      })),
    ];
  }
  push(labels.pipeline ?? shortIdOf(pipeline), atPipeline);
  if (run === null) return crumbs;
  const atRun = { ...atPipeline, run };
  push(labels.run ?? shortIdOf(run), atRun);
  if (step === null) return crumbs;
  const atStep = { ...atRun, step };
  push(step, atStep);
  return [
    ...crumbs,
    ...folderCrumbs(view, location.folder, (folder) => ({
      ...atStep,
      folder,
    })),
  ];
};

/**
 * The breadcrumb of a view, `Files › runs › nightly-e2e › …`: one crumb per
 * folder from the root to the current one, which is last.
 */
export const filesCrumbs = (
  view: FilesView,
  labels: RunsLabels = {},
): FilesCrumb[] => {
  const root: FilesCrumb = {
    label: "Files",
    view: viewAt(view, { area: "project", path: "/" }),
  };
  const { location } = view;
  if (location.area === "runs") {
    return [root, ...runsCrumbs(view, location, labels)];
  }
  return [
    root,
    ...folderCrumbs(view, location.path, (path) => ({
      area: "project",
      path,
    })),
  ];
};
