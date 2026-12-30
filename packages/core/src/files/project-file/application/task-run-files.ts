import type { ObjectStore } from "@scarn/core/artifacts/object-store";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  ArtifactExpiredError,
  ResourceNotFoundError,
  ResourceOwnershipError,
} from "@scarn/core/lib/errors";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type {
  ArtifactRepo,
  ArtifactWithRunContext,
} from "@scarn/core/tasks/task-artifact/application/artifact-repo";
import type { TaskRunRepo } from "@scarn/core/tasks/task-run/application/task-run-repo";
import {
  getTaskRunInputSchema,
  type GetTaskRunInput,
} from "@scarn/core/tasks/task-run/contracts/task-run-contracts";
import { filesGrantsOf } from "@scarn/core/tasks/task/domain/grants";
import {
  taskRunFilesCallSchema,
  taskRunOutputInputSchema,
  type CreateFileUploadInput,
  type DeleteProjectFilesInput,
  type DeletedProjectFilesContract,
  type FileUploadContract,
  type GetProjectFileInput,
  type ListProjectFilesInput,
  type MoveProjectFilesInput,
  type MovedProjectFilesContract,
  type ProjectFileContract,
  type ProjectFileDownloadUrlContract,
  type ProjectFolderPageContract,
  type RecordFileUploadInput,
  type TaskRunFilesInput,
  type TaskRunOutputDownloadUrlContract,
  type TaskRunOutputInput,
} from "../contracts/project-file-contracts";
import { isOwnRunOutput, type FilesActor } from "../domain/files-actor";
import { FilesRunCallLimitError } from "../domain/project-file";
import { PROJECT_FILE_LIMITS } from "../contracts/project-file-limits";
import { PROJECT_FILES_RUNS_ROOT } from "../contracts/project-file-path";
import {
  createFileUpload,
  type CreateFileUploadDeps,
} from "./create-file-upload";
import {
  deleteProjectFiles,
  type DeleteProjectFilesDeps,
} from "./delete-project-files";
import { requireFilesAccess, type FilesAccessDeps } from "./files-access";
import {
  getProjectFile,
  getProjectFileDownloadUrl,
  type GetProjectFileDeps,
  type GetProjectFileDownloadUrlDeps,
} from "./get-project-file";
import {
  listProjectFiles,
  type ListProjectFilesDeps,
} from "./list-project-files";
import {
  moveProjectFiles,
  type MoveProjectFilesDeps,
} from "./move-project-files";
import { requireObjectStore } from "./project-file-support";
import {
  recordFileUpload,
  type RecordFileUploadDeps,
} from "./record-file-upload";

/**
 * Files calls a running step makes under its claim (ADR 0037 decision 5).
 * Each call is counted against `PROJECT_FILE_LIMITS.maxCallsPerTaskRun` in
 * the statement that checks the claim, then made as the run: its project,
 * claiming user and its Task's files grants. Writes commit before they
 * return and are kept if the run later fails.
 */

export type TaskRunFilesDeps = FilesAccessDeps & {
  taskRunRepo: Pick<TaskRunRepo, "countFilesCall" | "loadWorkItemAccess">;
  timeProvider: TimeProvider;
  dbExecutor?: DbExecutor | undefined;
};

type TaskRunFilesActor = Extract<FilesActor, { kind: "taskRun" }>;

/**
 * Counts one Files call of the run under `claimToken`, and returns the new
 * count. Throws `FILES_RUN_CALL_LIMIT` (429) once the attempt has made
 * `maxCallsPerTaskRun` calls, or `ResourceOwnershipError` (409) when the
 * claim isn't held. The count resets each time the run is claimed.
 */
export const countFilesCall = async (
  taskRunId: UuidV7,
  claimToken: string,
  deps: Omit<TaskRunFilesDeps, "createUserAuthorizationService">,
): Promise<number> => {
  const limit = PROJECT_FILE_LIMITS.maxCallsPerTaskRun;
  const outcome = await deps.taskRunRepo.countFilesCall(
    taskRunId,
    claimToken,
    limit,
    deps.timeProvider.now(),
    deps.dbExecutor,
  );
  if (outcome.ok) {
    return outcome.count;
  }
  if (outcome.reason === "limitReached") {
    throw new FilesRunCallLimitError(limit);
  }
  throw new ResourceOwnershipError("Task", taskRunId);
};

const taskRunFilesActor = async (
  taskRunIdInput: GetTaskRunInput,
  claimToken: string,
  deps: TaskRunFilesDeps,
): Promise<TaskRunFilesActor> => {
  const taskRunId = getTaskRunInputSchema.parse(taskRunIdInput);
  await countFilesCall(taskRunId, claimToken, deps);
  const access = await deps.taskRunRepo.loadWorkItemAccess(
    taskRunId,
    deps.dbExecutor,
  );
  if (!access || access.task.projectId !== access.run.projectId) {
    throw new ResourceOwnershipError("Task", taskRunId);
  }
  return {
    kind: "taskRun",
    taskRunId,
    projectId: access.run.projectId,
    pipelineRunId: access.task.pipelineRunId,
    claimedByUserId: access.run.claimedByUserId,
    grants: filesGrantsOf(access.task.grants),
  };
};

const asTaskRun = async <Input extends { claimToken: string }>(
  taskRunId: GetTaskRunInput,
  input: Input,
  deps: TaskRunFilesDeps,
): Promise<{
  actor: TaskRunFilesActor;
  input: Omit<Input, "claimToken"> & { projectId: UuidV7 };
}> => {
  const { claimToken } = taskRunFilesCallSchema.parse(input);
  const actor = await taskRunFilesActor(taskRunId, claimToken, deps);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { claimToken: omitted, ...rest } = input;
  return { actor, input: { ...rest, projectId: actor.projectId } };
};

/** A running step's write, first half: see {@link createFileUpload}. */
export const createTaskRunFileUpload = async (
  taskRunId: GetTaskRunInput,
  input: TaskRunFilesInput<CreateFileUploadInput>,
  deps: TaskRunFilesDeps & CreateFileUploadDeps,
): Promise<FileUploadContract> => {
  const call = await asTaskRun(taskRunId, input, deps);
  return await createFileUpload(call.actor, call.input, deps);
};

/** A running step's write, second half: see {@link recordFileUpload}. */
export const recordTaskRunFileUpload = async (
  taskRunId: GetTaskRunInput,
  input: TaskRunFilesInput<RecordFileUploadInput>,
  deps: TaskRunFilesDeps & RecordFileUploadDeps,
): Promise<ProjectFileContract> => {
  const call = await asTaskRun(taskRunId, input, deps);
  return await recordFileUpload(call.actor, call.input, deps);
};

/** A running step's `list`: see {@link listProjectFiles}. */
export const listTaskRunFiles = async (
  taskRunId: GetTaskRunInput,
  input: TaskRunFilesInput<ListProjectFilesInput>,
  deps: TaskRunFilesDeps & ListProjectFilesDeps,
): Promise<ProjectFolderPageContract> => {
  const call = await asTaskRun(taskRunId, input, deps);
  return await listProjectFiles(call.actor, call.input, deps);
};

/** A running step's `stat`: see {@link getProjectFile}. */
export const getTaskRunFile = async (
  taskRunId: GetTaskRunInput,
  input: TaskRunFilesInput<GetProjectFileInput>,
  deps: TaskRunFilesDeps & GetProjectFileDeps,
): Promise<ProjectFileContract> => {
  const call = await asTaskRun(taskRunId, input, deps);
  return await getProjectFile(call.actor, call.input, deps);
};

/** A running step's `read`: see {@link getProjectFileDownloadUrl}. */
export const getTaskRunFileDownloadUrl = async (
  taskRunId: GetTaskRunInput,
  input: TaskRunFilesInput<GetProjectFileInput>,
  deps: TaskRunFilesDeps & GetProjectFileDownloadUrlDeps,
): Promise<ProjectFileDownloadUrlContract> => {
  const call = await asTaskRun(taskRunId, input, deps);
  return await getProjectFileDownloadUrl(call.actor, call.input, deps);
};

/** A running step's `move`: see {@link moveProjectFiles}. */
export const moveTaskRunFiles = async (
  taskRunId: GetTaskRunInput,
  input: TaskRunFilesInput<MoveProjectFilesInput>,
  deps: TaskRunFilesDeps & MoveProjectFilesDeps,
): Promise<MovedProjectFilesContract> => {
  const call = await asTaskRun(taskRunId, input, deps);
  return await moveProjectFiles(call.actor, call.input, deps);
};

/** A running step's `delete`: see {@link deleteProjectFiles}. */
export const deleteTaskRunFiles = async (
  taskRunId: GetTaskRunInput,
  input: TaskRunFilesInput<DeleteProjectFilesInput>,
  deps: TaskRunFilesDeps & DeleteProjectFilesDeps,
): Promise<DeletedProjectFilesContract> => {
  const call = await asTaskRun(taskRunId, input, deps);
  return await deleteProjectFiles(call.actor, call.input, deps);
};

/**
 * A running step reading one of its own pipeline run's outputs under
 * `/runs`: an artifact of any step in the same pipeline run, or its own
 * when it runs outside one. No files grant is needed, only the claiming
 * user's `files:read`. Any other artifact, or a deleted one, is reported as
 * missing. Returns the artifact for the caller to serve.
 */
export const getTaskRunOutput = async (
  taskRunId: GetTaskRunInput,
  input: TaskRunOutputInput,
  deps: TaskRunFilesDeps & {
    artifactRepo: Pick<ArtifactRepo, "findWithRunContextById">;
  },
): Promise<ArtifactWithRunContext> => {
  const { claimToken, artifactId } = taskRunOutputInputSchema.parse(input);
  const actor = await taskRunFilesActor(taskRunId, claimToken, deps);
  const artifact = await deps.artifactRepo.findWithRunContextById(
    parseUuidV7(artifactId),
    deps.dbExecutor,
  );
  if (
    !artifact ||
    artifact.deletedAt !== null ||
    !isOwnRunOutput(actor, {
      projectId: parseUuidV7(artifact.projectId),
      taskRunId: parseUuidV7(artifact.taskRunId),
      pipelineRunId: artifact.pipelineRunId,
    })
  ) {
    throw new ResourceNotFoundError("Artifact", artifactId);
  }
  await requireFilesAccess(
    actor,
    actor.projectId,
    PROJECT_FILES_RUNS_ROOT,
    "read",
    deps,
    deps.dbExecutor,
    { ownRunOutput: true },
  );
  return artifact;
};

const OUTPUT_DOWNLOAD_URL_EXPIRES_IN_SECONDS = 300;

/**
 * {@link getTaskRunOutput} with a short-lived presigned GET `url` for its
 * bytes (`null` when the object store can't presign). An output whose bytes
 * aged out is 410 `ARTIFACT_EXPIRED`.
 */
export const getTaskRunOutputDownloadUrl = async (
  taskRunId: GetTaskRunInput,
  input: TaskRunOutputInput,
  deps: TaskRunFilesDeps & {
    artifactRepo: Pick<ArtifactRepo, "findWithRunContextById">;
    objectStore: ObjectStore | null;
  },
): Promise<TaskRunOutputDownloadUrlContract> => {
  const artifact = await getTaskRunOutput(taskRunId, input, deps);
  if (artifact.objectKey === null || artifact.sizeBytes === null) {
    throw new ArtifactExpiredError(artifact.id);
  }
  const url = await requireObjectStore(deps.objectStore).getPresignedGetUrl(
    artifact.objectKey,
    OUTPUT_DOWNLOAD_URL_EXPIRES_IN_SECONDS,
  );
  return {
    artifactId: artifact.id,
    taskRunId: artifact.taskRunId,
    relativeStorePath: artifact.relativeStorePath,
    sizeBytes: artifact.sizeBytes,
    contentType: artifact.contentType,
    url,
    expiresInSeconds: OUTPUT_DOWNLOAD_URL_EXPIRES_IN_SECONDS,
  };
};
