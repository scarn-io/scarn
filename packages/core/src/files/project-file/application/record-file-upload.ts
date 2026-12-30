import type { Logger } from "@scarn/observability/logging";
import type { ObjectStore } from "@scarn/core/artifacts/object-store";
import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { InMemoryDomainEventDispatcher } from "@scarn/core/lib/domain-events/in-memory-domain-event-dispatcher";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import {
  loadStorePlan,
  meterStoreBytes,
  type StoreUsageMeteringDeps,
} from "@scarn/core/store/store-entry/application/store-usage-metering";
import {
  recordFileUploadInputSchema,
  type ProjectFileContract,
  type RecordFileUploadInput,
} from "../contracts/project-file-contracts";
import { projectFileToContract } from "./project-file-contract-mapper";
import type { FilesActor } from "../domain/files-actor";
import {
  assertFileSizeAllowed,
  FilesSizeMismatchError,
  FilesUploadNotFoundError,
  inferKind,
  resolveContentType,
} from "../domain/project-file";
import { ProjectFileWrittenDomainEvent } from "../domain/project-file-written.domain-event";
import { requireFilesAccess, type FilesAccessDeps } from "./files-access";
import type { ProjectFileRepo } from "./project-file-repo";
import {
  actorMayOverwrite,
  deleteObjectsAfterCommit,
  requireObjectStore,
} from "./project-file-support";
import type { ProjectFileUploadRepo } from "./project-file-upload-repo";

export type RecordFileUploadDeps = FilesAccessDeps &
  StoreUsageMeteringDeps & {
    projectFileRepo: Pick<ProjectFileRepo, "upsertWrite">;
    projectFileUploadRepo: Pick<ProjectFileUploadRepo, "lockById" | "delete">;
    objectStore: ObjectStore | null;
    domainEventDispatcher: InMemoryDomainEventDispatcher;
    timeProvider: TimeProvider;
    logger?: Logger | undefined;
    dbExecutor?: DbExecutor | undefined;
  };

/**
 * Finishes a write started by {@link createFileUpload}. The uploaded object
 * must exist at `sizeBytes`. In one transaction it checks access, the
 * overwrite rule, `ifRevision` and the caps again, points the file at the
 * new object, adds the size change to the org's storage and raises
 * `project-file.written`. The replaced object is deleted after commit. When
 * any check fails nothing changes: the current file keeps its bytes, and the
 * upload stays pending until it is recorded or pruned.
 */
export const recordFileUpload = async (
  actor: FilesActor,
  input: RecordFileUploadInput,
  deps: RecordFileUploadDeps,
): Promise<ProjectFileContract> => {
  const parsed = recordFileUploadInputSchema.parse(input);
  const projectId = parseUuidV7(parsed.projectId);
  const uploadId = parseUuidV7(parsed.uploadId);
  assertFileSizeAllowed(parsed.sizeBytes);
  const db = deps.dbExecutor ?? getDb();

  const outcome = await db.transaction(async (tx) => {
    const now = deps.timeProvider.now();
    const upload = await deps.projectFileUploadRepo.lockById(
      tx,
      projectId,
      uploadId,
    );
    if (!upload || upload.expiresAt <= now) {
      throw new FilesUploadNotFoundError(uploadId);
    }
    const writer = await requireFilesAccess(
      actor,
      projectId,
      upload.path,
      "write",
      deps,
      tx,
    );
    if (
      writer.updatedByUserId !== upload.createdByUserId ||
      writer.updatedByTaskRunId !== upload.createdByTaskRunId
    ) {
      throw new FilesUploadNotFoundError(uploadId);
    }

    const objectStore = requireObjectStore(deps.objectStore);
    const head = await objectStore.headObject(upload.objectKey);
    if (!head || head.sizeBytes !== parsed.sizeBytes) {
      throw new FilesSizeMismatchError(
        upload.path,
        parsed.sizeBytes,
        head?.sizeBytes ?? null,
      );
    }

    const plan = await loadStorePlan(projectId, now, deps, tx);
    const contentType = resolveContentType(
      upload.path,
      upload.contentType,
      head.contentType,
    );
    const { file, replaced } = await deps.projectFileRepo.upsertWrite(tx, {
      projectId,
      path: upload.path,
      newFileId: upload.fileId,
      objectKey: upload.objectKey,
      sizeBytes: head.sizeBytes,
      contentType,
      kind: inferKind(upload.path, contentType),
      overwrite: actorMayOverwrite(actor, upload.path),
      ifRevision: upload.ifRevision ?? undefined,
      maxFiles: plan.limits.maxProjectFilesPerProject,
      ...writer,
      now,
    });
    const sizeDeltaBytes = file.sizeBytes - (replaced?.sizeBytes ?? 0);
    await meterStoreBytes(plan, sizeDeltaBytes, deps, tx);
    await deps.projectFileUploadRepo.delete(tx, uploadId);
    await deps.domainEventDispatcher.publish(
      [
        new ProjectFileWrittenDomainEvent(
          {
            orgId: plan.orgId,
            projectId,
            fileId: file.id,
            path: file.path,
            revision: file.revision,
            sizeBytes: file.sizeBytes,
            sizeDeltaBytes,
            contentType: file.contentType,
            created: replaced === null,
            updatedByUserId: file.updatedByUserId,
            updatedByTaskRunId: file.updatedByTaskRunId,
          },
          now,
        ),
      ],
      tx,
    );
    return { file, replaced };
  });

  if (
    outcome.replaced &&
    outcome.replaced.objectKey !== outcome.file.objectKey
  ) {
    await deleteObjectsAfterCommit([outcome.replaced.objectKey], deps);
  }
  return projectFileToContract(outcome.file);
};
