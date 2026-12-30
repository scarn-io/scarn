import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { STORAGE_RETENTION_DAYS } from "@scarn/core/billing/usage-meter/domain/storage-retention";
import { CoreValidationError } from "@scarn/core/lib/errors";
import { FILES_ERROR_CODES } from "../../project-file/contracts/project-file-limits";

/**
 * Run outputs: task artifacts as `/runs` shows them (ADR 0037 decisions 10
 * and 11). Folder names are display names computed when listing; levels are
 * addressed by id.
 */

/**
 * Characters of a run id shown in its folder name. Taken from the end: a
 * UUIDv7 starts with its timestamp, so its first characters repeat across
 * every run of the same few weeks.
 */
export const RUN_SHORT_ID_LENGTH = 4;

export const runShortId = (id: string): string =>
  id.slice(-RUN_SHORT_ID_LENGTH);

/** The folder name of `Other`, for Task runs outside a pipeline run. */
export const OTHER_RUNS_FOLDER_NAME = "Other";

/** What a Task with no name is listed as under `Other`. */
export const UNNAMED_TASK_FOLDER_NAME = "Task";

const MS_PER_DAY = 24 * 60 * 60 * 1_000;

/** When an output's bytes age past `STORAGE_RETENTION_DAYS`. */
export const runOutputExpiresAt = (createdAt: Date): Date =>
  new Date(createdAt.getTime() + STORAGE_RETENTION_DAYS * MS_PER_DAY);

/**
 * Whether an output's bytes are gone: retention cleared them, or it has
 * reached {@link runOutputExpiresAt} and the sweep hasn't run yet.
 */
export const isRunOutputExpired = (
  output: { createdAt: Date; stored: boolean },
  now: Date,
): boolean =>
  !output.stored ||
  now.getTime() >= runOutputExpiresAt(output.createdAt).getTime();

/**
 * A folder inside a run's outputs, as `/` or `/a/b`. Returns the prefix its
 * outputs' `relativeStorePath` starts with: `""` or `a/b/`.
 */
export const runOutputsFolderPrefix = (folder: string): string => {
  const segments = folder === "/" ? [] : folder.split("/").slice(1);
  if (
    !folder.startsWith("/") ||
    segments.some((segment) => segment === "" || segment === "..")
  ) {
    throw new CoreValidationError(
      `${JSON.stringify(folder)} is not a folder: use "/" or "/a/b"`,
      FILES_ERROR_CODES.invalidPath,
      { folder },
    );
  }
  return segments.map((segment) => `${segment}/`).join("");
};

const pad = (value: number): string => String(value).padStart(2, "0");

/**
 * A run's folder name, `YYYY-MM-DD HH:mm · <last 4 of its id>`, its start in
 * UTC: the name the `/runs` listing gives it.
 */
export const runFolderName = (startedAt: Date, runId: string): string =>
  `${String(startedAt.getUTCFullYear())}-${pad(startedAt.getUTCMonth() + 1)}-${pad(startedAt.getUTCDate())} ${pad(startedAt.getUTCHours())}:${pad(startedAt.getUTCMinutes())} · ${runShortId(runId)}`;

/**
 * Where an output sits under `/runs`: the ids that address its level and
 * the display names the listing gives them.
 */
export type RunOutputPlace =
  | {
      kind: "step";
      pipelineGraphId: UuidV7;
      pipelineName: string;
      pipelineRunId: UuidV7;
      runStartedAt: Date;
      nodeKey: string;
    }
  | {
      kind: "other";
      taskId: UuidV7;
      taskName: string;
      taskRunId: UuidV7;
      runStartedAt: Date;
    };

/** An output's full path under `/runs`, built from the listing's names. */
export const runOutputDisplayPath = (
  place: RunOutputPlace,
  relativeStorePath: string,
): string => {
  const segments =
    place.kind === "step"
      ? [
          place.pipelineName,
          runFolderName(place.runStartedAt, place.pipelineRunId),
          place.nodeKey,
        ]
      : [
          OTHER_RUNS_FOLDER_NAME,
          place.taskName,
          runFolderName(place.runStartedAt, place.taskRunId),
        ];
  return ["/runs", ...segments, relativeStorePath].join("/");
};
