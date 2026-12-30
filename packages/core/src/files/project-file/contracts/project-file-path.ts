import { CoreValidationError } from "@scarn/core/lib/errors";
import {
  FILES_ERROR_CODES,
  PROJECT_FILE_LIMITS,
} from "@scarn/core/files/project-file/contracts/project-file-limits";

/**
 * Paths in a project's Files area (ADR 0037 decision 1). A path is absolute
 * (`/reports/weekly/latest.html`), at most 512 characters, made of segments
 * of `[A-Za-z0-9._ -]` with no leading or trailing space, no `.` or `..`
 * segments, no empty segments and no trailing slash. Paths compare
 * case-sensitively. `/runs` and everything under it is the read-only view of
 * run outputs, so no stored file may live there.
 */

export type ProjectFilePath = string & { readonly __brand: "projectFilePath" };

/** A folder: `/` or a path that files may live under. */
export type ProjectFolderPath = string & {
  readonly __brand: "projectFolderPath";
};

export const PROJECT_FILES_ROOT = "/" as ProjectFolderPath;
export const PROJECT_FILES_RUNS_ROOT = "/runs";

const SEGMENT_PATTERN = /^[A-Za-z0-9._ -]+$/;

const segmentProblem = (segment: string): string | null => {
  if (segment.length === 0) {
    return "has an empty segment";
  }
  if (segment === "." || segment === "..") {
    return `has a ${JSON.stringify(segment)} segment`;
  }
  if (!SEGMENT_PATTERN.test(segment)) {
    return "may only use A-Z, a-z, 0-9, '.', '_', ' ' and '-' in its segments";
  }
  if (segment.startsWith(" ") || segment.endsWith(" ")) {
    return "has a segment starting or ending with a space";
  }
  return null;
};

const pathProblem = (value: string): string | null => {
  if (!value.startsWith("/")) {
    return "must start with '/'";
  }
  if (value === "/") {
    return "must name a file, not the root";
  }
  if (value.length > PROJECT_FILE_LIMITS.maxPathLength) {
    return `must be at most ${String(PROJECT_FILE_LIMITS.maxPathLength)} characters`;
  }
  if (value.endsWith("/")) {
    return "must not end with '/'";
  }
  for (const segment of value.slice(1).split("/")) {
    const problem = segmentProblem(segment);
    if (problem !== null) {
      return problem;
    }
  }
  return null;
};

export const isReservedProjectFilePath = (value: string): boolean =>
  value === PROJECT_FILES_RUNS_ROOT ||
  value.startsWith(`${PROJECT_FILES_RUNS_ROOT}/`);

const invalidPath = (value: string, problem: string): CoreValidationError =>
  new CoreValidationError(
    `File path ${JSON.stringify(value)} ${problem}`,
    FILES_ERROR_CODES.invalidPath,
    { path: value },
  );

const reservedPath = (value: string): CoreValidationError =>
  new CoreValidationError(
    `${PROJECT_FILES_RUNS_ROOT} is reserved for run outputs and is read-only: ${JSON.stringify(value)}`,
    FILES_ERROR_CODES.reservedPath,
    { path: value },
  );

export const isProjectFilePath = (value: string): value is ProjectFilePath =>
  pathProblem(value) === null && !isReservedProjectFilePath(value);

/** Validates a stored file's path; throws `FILES_INVALID_PATH` or `FILES_RESERVED_PATH`. */
export const parseProjectFilePath = (value: string): ProjectFilePath => {
  const problem = pathProblem(value);
  if (problem !== null) {
    throw invalidPath(value, problem);
  }
  if (isReservedProjectFilePath(value)) {
    throw reservedPath(value);
  }
  return value as ProjectFilePath;
};

/**
 * Validates a folder: `/`, or anything that would be a valid file path.
 * `/runs` is refused unless `allowRuns` is set, for reads of run outputs.
 */
export const parseProjectFolderPath = (
  value: string,
  options: { allowRuns?: boolean } = {},
): ProjectFolderPath => {
  if (value === "/") {
    return PROJECT_FILES_ROOT;
  }
  const problem = pathProblem(value);
  if (problem !== null) {
    throw invalidPath(value, problem);
  }
  if (options.allowRuns !== true && isReservedProjectFilePath(value)) {
    throw reservedPath(value);
  }
  return value as ProjectFolderPath;
};

/** True when `path` is `folder` itself or anywhere below it. `/` holds everything. */
export const isUnderFolder = (path: string, folder: string): boolean =>
  folder === "/" || path === folder || path.startsWith(`${folder}/`);

/** Every folder holding `path`, from `/` down to its direct parent. */
export const parentFolders = (path: string): ProjectFolderPath[] => {
  const segments = path.split("/").slice(1, -1);
  return [
    PROJECT_FILES_ROOT,
    ...segments.map(
      (_, index) =>
        `/${segments.slice(0, index + 1).join("/")}` as ProjectFolderPath,
    ),
  ];
};

/** `folder` joined with a relative path such as `a.html` or `x/b.html`, validated. */
export const joinPath = (folder: string, relative: string): ProjectFilePath =>
  parseProjectFilePath(
    folder === "/" ? `/${relative}` : `${folder}/${relative}`,
  );
