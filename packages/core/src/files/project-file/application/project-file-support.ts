import type { Logger } from "@scarn/observability/logging";
import type { ObjectStore } from "@scarn/core/artifacts/object-store";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { ConfigurationError } from "@scarn/core/lib/errors";
import { filesGrantsCover, type FilesActor } from "../domain/files-actor";
import {
  FilesNotFoundError,
  type ProjectFileEntity,
} from "../domain/project-file";
import { parseProjectFilePath } from "../contracts/project-file-path";
import type { ProjectFileRepo } from "./project-file-repo";

/**
 * People may always replace a file (ADR 0037 decision 6); a step only with
 * a write grant that has `overwrite: true` covering the path.
 */
export const actorMayOverwrite = (actor: FilesActor, path: string): boolean =>
  actor.kind === "user" || filesGrantsCover(actor.grants, "overwrite", path);

export const requireObjectStore = (
  objectStore: ObjectStore | null | undefined,
): ObjectStore => {
  if (!objectStore) {
    throw new ConfigurationError(
      "Object storage is not configured; Files needs it",
      "OBJECT_STORAGE_NOT_CONFIGURED",
    );
  }
  return objectStore;
};

/** A file by path or id, or `FILES_NOT_FOUND`. */
export const findProjectFile = async (
  projectId: UuidV7,
  target: { path?: string | undefined; id?: UuidV7 | undefined },
  repo: Pick<ProjectFileRepo, "findByPath" | "findById">,
  dbExecutor?: DbExecutor,
): Promise<ProjectFileEntity | null> =>
  target.id !== undefined
    ? await repo.findById(projectId, target.id, dbExecutor)
    : await repo.findByPath(
        projectId,
        parseProjectFilePath(target.path ?? ""),
        dbExecutor,
      );

export const requireFound = (
  file: ProjectFileEntity | null,
  target: { path?: string | undefined; id?: string | undefined },
): ProjectFileEntity => {
  if (!file) {
    throw new FilesNotFoundError(target.path ?? target.id ?? "");
  }
  return file;
};

/**
 * Deletes objects no file points at any more. Call after the transaction
 * that let go of them commits. Best-effort: failures are logged and leave
 * the object behind.
 */
export const deleteObjectsAfterCommit = async (
  objectKeys: readonly string[],
  deps: { objectStore: ObjectStore | null; logger?: Logger | undefined },
): Promise<void> => {
  const { objectStore } = deps;
  if (!objectStore || objectKeys.length === 0) {
    return;
  }
  const results = await Promise.allSettled(
    objectKeys.map(async (key) => {
      await objectStore.deleteObject(key);
    }),
  );
  results.forEach((result, index) => {
    if (result.status === "rejected") {
      deps.logger?.warn(
        { objectKey: objectKeys[index], err: result.reason as Error },
        "Could not delete a project file's object; it is left behind",
      );
    }
  });
};
