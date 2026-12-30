import type { ObjectStore } from "@scarn/core/artifacts/object-store";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  getProjectFileInputSchema,
  type GetProjectFileInput,
  type ProjectFileContract,
  type ProjectFileDownloadUrlContract,
} from "../contracts/project-file-contracts";
import { projectFileToContract } from "./project-file-contract-mapper";
import type { FilesActor } from "../domain/files-actor";
import {
  FilesNotFoundError,
  type ProjectFileEntity,
} from "../domain/project-file";
import {
  PROJECT_FILES_ROOT,
  parseProjectFilePath,
} from "../contracts/project-file-path";
import { requireFilesAccess, type FilesAccessDeps } from "./files-access";
import type { ProjectFileRepo } from "./project-file-repo";
import { requireObjectStore } from "./project-file-support";

export type GetProjectFileDeps = FilesAccessDeps & {
  projectFileRepo: Pick<ProjectFileRepo, "findByPath" | "findById">;
  dbExecutor?: DbExecutor | undefined;
};

export type GetProjectFileDownloadUrlDeps = GetProjectFileDeps & {
  objectStore: ObjectStore | null;
};

const DOWNLOAD_URL_EXPIRES_IN_SECONDS = 300;

/**
 * Loads a readable file by path or id. By path, access is checked first; by
 * id, on the path the file has now. A file the actor may not read is
 * reported as missing to a step, so ids don't reveal paths outside its
 * grants.
 */
const loadReadableFile = async (
  actor: FilesActor,
  projectId: UuidV7,
  target: { path?: string | undefined; id?: string | undefined },
  deps: GetProjectFileDeps,
): Promise<ProjectFileEntity> => {
  if (target.id === undefined) {
    const path = parseProjectFilePath(target.path ?? "");
    await requireFilesAccess(
      actor,
      projectId,
      path,
      "read",
      deps,
      deps.dbExecutor,
    );
    const file = await deps.projectFileRepo.findByPath(
      projectId,
      path,
      deps.dbExecutor,
    );
    if (!file) {
      throw new FilesNotFoundError(path);
    }
    return file;
  }
  const file = await deps.projectFileRepo.findById(
    projectId,
    parseUuidV7(target.id),
    deps.dbExecutor,
  );
  if (!file) {
    if (actor.kind === "user") {
      await requireFilesAccess(
        actor,
        projectId,
        PROJECT_FILES_ROOT,
        "read",
        deps,
        deps.dbExecutor,
      );
    }
    throw new FilesNotFoundError(target.id);
  }
  try {
    await requireFilesAccess(
      actor,
      projectId,
      file.path,
      "read",
      deps,
      deps.dbExecutor,
    );
  } catch (error) {
    if (actor.kind === "taskRun") {
      throw new FilesNotFoundError(target.id);
    }
    throw error;
  }
  return file;
};

/** A file's details by `path` or `id`. Needs read access to its path. */
export const getProjectFile = async (
  actor: FilesActor,
  input: GetProjectFileInput,
  deps: GetProjectFileDeps,
): Promise<ProjectFileContract> => {
  const parsed = getProjectFileInputSchema.parse(input);
  const file = await loadReadableFile(
    actor,
    parseUuidV7(parsed.projectId),
    parsed,
    deps,
  );
  return projectFileToContract(file);
};

/**
 * A file's details and a short-lived presigned GET URL for its bytes
 * (`null` when the object store can't presign, so the caller proxies).
 */
export const getProjectFileDownloadUrl = async (
  actor: FilesActor,
  input: GetProjectFileInput,
  deps: GetProjectFileDownloadUrlDeps,
): Promise<ProjectFileDownloadUrlContract> => {
  const parsed = getProjectFileInputSchema.parse(input);
  const file = await loadReadableFile(
    actor,
    parseUuidV7(parsed.projectId),
    parsed,
    deps,
  );
  const objectStore = requireObjectStore(deps.objectStore);
  const url = await objectStore.getPresignedGetUrl(
    file.objectKey,
    DOWNLOAD_URL_EXPIRES_IN_SECONDS,
  );
  return {
    file: projectFileToContract(file),
    url,
    expiresInSeconds: DOWNLOAD_URL_EXPIRES_IN_SECONDS,
  };
};
