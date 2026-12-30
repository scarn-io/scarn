import type { Logger } from "@scarn/observability/logging";
import type { ObjectStore } from "@scarn/core/artifacts/object-store";
import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { InMemoryDomainEventDispatcher } from "@scarn/core/lib/domain-events/in-memory-domain-event-dispatcher";
import { CoreValidationError } from "@scarn/core/lib/errors";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import {
  loadStorePlan,
  meterStoreBytes,
  type StoreUsageMeteringDeps,
} from "@scarn/core/store/store-entry/application/store-usage-metering";
import {
  deleteProjectFilesInputSchema,
  type DeletedProjectFilesContract,
  type DeleteProjectFilesInput,
} from "../contracts/project-file-contracts";
import type { FilesActor } from "../domain/files-actor";
import { assertRevisionMatches } from "../domain/project-file";
import { FILES_ERROR_CODES } from "../contracts/project-file-limits";
import { ProjectFileDeletedDomainEvent } from "../domain/project-file-deleted.domain-event";
import { parseProjectFilePath } from "../contracts/project-file-path";
import { requireFilesAccess, type FilesAccessDeps } from "./files-access";
import type { ProjectFileRepo } from "./project-file-repo";
import { deleteObjectsAfterCommit } from "./project-file-support";

export type DeleteProjectFilesDeps = FilesAccessDeps &
  StoreUsageMeteringDeps & {
    projectFileRepo: Pick<ProjectFileRepo, "deleteByPaths">;
    objectStore: ObjectStore | null;
    domainEventDispatcher: InMemoryDomainEventDispatcher;
    timeProvider: TimeProvider;
    logger?: Logger | undefined;
    dbExecutor?: DbExecutor | undefined;
  };

/**
 * Deletes files by path, all in one transaction: takes their bytes off the
 * org's storage and raises `project-file.deleted` for each; their objects
 * are deleted after commit. Paths without a file are skipped. With one path,
 * `ifRevision` must match or nothing is deleted. A step needs a `delete`
 * grant on every path.
 */
export const deleteProjectFiles = async (
  actor: FilesActor,
  input: DeleteProjectFilesInput,
  deps: DeleteProjectFilesDeps,
): Promise<DeletedProjectFilesContract> => {
  const parsed = deleteProjectFilesInputSchema.parse(input);
  const projectId = parseUuidV7(parsed.projectId);
  const paths = [...new Set(parsed.paths.map(parseProjectFilePath))];
  if (parsed.ifRevision !== undefined && paths.length !== 1) {
    throw new CoreValidationError(
      "ifRevision applies to deleting a single file",
      FILES_ERROR_CODES.invalidPath,
      { paths },
    );
  }
  const db = deps.dbExecutor ?? getDb();

  const deleted = await db.transaction(async (tx) => {
    let writer = null;
    for (const path of paths) {
      writer = await requireFilesAccess(
        actor,
        projectId,
        path,
        "delete",
        deps,
        tx,
      );
    }
    const now = deps.timeProvider.now();
    const plan = await loadStorePlan(projectId, now, deps, tx);
    const files = await deps.projectFileRepo.deleteByPaths(
      tx,
      projectId,
      paths,
    );
    const [only] = paths;
    if (parsed.ifRevision !== undefined && only !== undefined) {
      assertRevisionMatches(only, files[0] ?? null, parsed.ifRevision);
    }
    const bytes = files.reduce((sum, file) => sum + file.sizeBytes, 0);
    await meterStoreBytes(plan, -bytes, deps, tx);
    await deps.domainEventDispatcher.publish(
      files.map(
        (file) =>
          new ProjectFileDeletedDomainEvent(
            {
              orgId: plan.orgId,
              projectId,
              fileId: file.id,
              path: file.path,
              sizeBytes: file.sizeBytes,
              deletedByUserId: writer?.updatedByUserId ?? null,
              deletedByTaskRunId: writer?.updatedByTaskRunId ?? null,
            },
            now,
          ),
      ),
      tx,
    );
    return files;
  });

  await deleteObjectsAfterCommit(
    deleted.map((file) => file.objectKey),
    deps,
  );
  return {
    deleted: deleted.map((file) => file.path),
    bytesFreed: deleted.reduce((sum, file) => sum + file.sizeBytes, 0),
  };
};
