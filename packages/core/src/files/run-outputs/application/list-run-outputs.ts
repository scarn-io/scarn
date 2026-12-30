import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { CoreValidationError } from "@scarn/core/lib/errors";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import {
  requireFilesAccess,
  type FilesAccessDeps,
} from "../../project-file/application/files-access";
import type { FilesActor } from "../../project-file/domain/files-actor";
import { PROJECT_FILE_LIMITS } from "../../project-file/contracts/project-file-limits";
import { PROJECT_FILES_RUNS_ROOT } from "../../project-file/contracts/project-file-path";
import {
  RUN_OUTPUTS_OTHER,
  listRunOutputsInputSchema,
  type ListRunOutputsInput,
  type RunOutputsEntryContract,
  type RunOutputsPageContract,
} from "../contracts/run-outputs-contracts";
import {
  isRunOutputExpired,
  runOutputExpiresAt,
  runShortId,
} from "../domain/run-output";
import type {
  RunOutputsEntry,
  RunOutputsLevel,
  RunOutputsRepo,
} from "./run-outputs-repo";

export type ListRunOutputsDeps = FilesAccessDeps & {
  runOutputsRepo: Pick<RunOutputsRepo, "listLevel">;
  timeProvider: TimeProvider;
  dbExecutor?: DbExecutor | undefined;
};

type ParsedInput = ReturnType<typeof listRunOutputsInputSchema.parse>;

const refuseExtra = (
  parsed: ParsedInput,
  keys: ReadonlyArray<keyof ParsedInput>,
): void => {
  const extra = keys.filter((key) => parsed[key] !== undefined);
  if (extra.length > 0) {
    throw new CoreValidationError(
      `${extra.join(", ")} can't be used at this level of /runs`,
      "VALIDATION_ERROR",
      { extra },
    );
  }
};

const refuseFolder = (parsed: ParsedInput): void => {
  if (parsed.folder !== "/") {
    throw new CoreValidationError(
      "folder needs a step (nodeKey) or a Task run (taskRunId)",
      "VALIDATION_ERROR",
    );
  }
};

const otherLevel = (parsed: ParsedInput): RunOutputsLevel => {
  refuseExtra(parsed, ["pipelineRunId", "nodeKey"]);
  if (parsed.taskId === undefined) {
    refuseExtra(parsed, ["taskRunId"]);
    refuseFolder(parsed);
    return { kind: "other" };
  }
  const taskId = parseUuidV7(parsed.taskId);
  if (parsed.taskRunId === undefined) {
    refuseFolder(parsed);
    return { kind: "otherTask", taskId };
  }
  return {
    kind: "otherRun",
    taskId,
    taskRunId: parseUuidV7(parsed.taskRunId),
    folder: parsed.folder,
  };
};

/** Which level the ids address; each id needs the ones above it. */
const levelOf = (parsed: ParsedInput): RunOutputsLevel => {
  if (parsed.pipelineGraphId === undefined) {
    refuseExtra(parsed, ["pipelineRunId", "nodeKey", "taskId", "taskRunId"]);
    refuseFolder(parsed);
    return { kind: "root" };
  }
  if (parsed.pipelineGraphId === RUN_OUTPUTS_OTHER) {
    return otherLevel(parsed);
  }
  refuseExtra(parsed, ["taskId", "taskRunId"]);
  const pipelineGraphId = parseUuidV7(parsed.pipelineGraphId);
  if (parsed.pipelineRunId === undefined) {
    refuseExtra(parsed, ["nodeKey"]);
    refuseFolder(parsed);
    return { kind: "pipeline", pipelineGraphId };
  }
  const pipelineRunId = parseUuidV7(parsed.pipelineRunId);
  if (parsed.nodeKey === undefined) {
    refuseFolder(parsed);
    return { kind: "pipelineRun", pipelineGraphId, pipelineRunId };
  }
  return {
    kind: "step",
    pipelineGraphId,
    pipelineRunId,
    nodeKey: parsed.nodeKey,
    folder: parsed.folder,
  };
};

const entryToContract = (
  entry: RunOutputsEntry,
  folder: string,
  now: Date,
): RunOutputsEntryContract => {
  switch (entry.type) {
    case "output":
      return {
        type: "output",
        name: entry.name,
        path: `${folder === "/" ? "" : folder}/${entry.name}`,
        artifactId: entry.artifactId,
        taskRunId: entry.taskRunId,
        relativeStorePath: entry.relativeStorePath,
        sizeBytes: entry.sizeBytes,
        contentType: entry.contentType,
        kind: entry.kind,
        createdAt: entry.createdAt.toISOString(),
        updatedAt: entry.createdAt.toISOString(),
        expiresAt: runOutputExpiresAt(entry.createdAt).toISOString(),
        expired: isRunOutputExpired(entry, now),
        bundle: entry.bundle,
      };
    case "pipelineRun":
      return {
        ...entry,
        updatedAt: entry.updatedAt.toISOString(),
        startedAt: entry.startedAt.toISOString(),
        shortId: runShortId(entry.pipelineRunId),
      };
    case "taskRun":
      return {
        ...entry,
        updatedAt: entry.updatedAt.toISOString(),
        startedAt: entry.startedAt.toISOString(),
        shortId: runShortId(entry.taskRunId),
      };
    default:
      return { ...entry, updatedAt: entry.updatedAt.toISOString() };
  }
};

/**
 * One page of one level of `/runs`, the read-only view of a project's task
 * artifacts (ADR 0037 decisions 10 and 11): pipelines and `Other`; a
 * pipeline's runs; a run's steps; a step's outputs, foldered by
 * `relativeStorePath`. Under `Other`: Tasks, then their runs, then outputs.
 * Each folder's `updatedAt` is its newest output's `createdAt`. Deleted
 * outputs are left out; expired ones are listed with `expired: true`.
 * Folders come before outputs; then by name or newest first.
 */
export const listRunOutputs = async (
  actor: FilesActor,
  input: ListRunOutputsInput,
  deps: ListRunOutputsDeps,
): Promise<RunOutputsPageContract> => {
  const parsed = listRunOutputsInputSchema.parse(input);
  const projectId: UuidV7 = parseUuidV7(parsed.projectId);
  const level = levelOf(parsed);
  await requireFilesAccess(
    actor,
    projectId,
    PROJECT_FILES_RUNS_ROOT,
    "read",
    deps,
    deps.dbExecutor,
  );
  const page = await deps.runOutputsRepo.listLevel(
    projectId,
    level,
    {
      after: parsed.after && {
        ...parsed.after,
        updatedAt: new Date(parsed.after.updatedAt),
      },
      limit: parsed.limit ?? PROJECT_FILE_LIMITS.listPageSize,
      sort: parsed.sort,
    },
    deps.dbExecutor,
  );
  const now = deps.timeProvider.now();
  return {
    items: page.entries.map((entry) =>
      entryToContract(entry, parsed.folder, now),
    ),
    nextAfter: page.nextAfter && {
      ...page.nextAfter,
      updatedAt: page.nextAfter.updatedAt.toISOString(),
    },
  };
};
