import type { ObjectStore } from "@scarn/core/artifacts/object-store";
import { ensureUsageAllowed } from "@scarn/core/billing/usage-meter/application/ensure-usage-allowed";
import {
  createUuidV7,
  parseUuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { ConfigurationError } from "@scarn/core/lib/errors";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import {
  loadStorePlan,
  type StoreUsageMeteringDeps,
} from "@scarn/core/store/store-entry/application/store-usage-metering";
import {
  createFileUploadInputSchema,
  type CreateFileUploadInput,
  type FileUploadContract,
} from "../contracts/project-file-contracts";
import type { FilesActor } from "../domain/files-actor";
import {
  assertFileSizeAllowed,
  assertMayWrite,
  FilesProjectFullError,
  projectFileObjectKey,
} from "../domain/project-file";
import { parseProjectFilePath } from "../contracts/project-file-path";
import {
  FILE_UPLOAD_RECORD_WINDOW_SECONDS,
  FILE_UPLOAD_URL_EXPIRES_IN_SECONDS,
} from "../domain/project-file-upload";
import { requireFilesAccess, type FilesAccessDeps } from "./files-access";
import type { ProjectFileRepo } from "./project-file-repo";
import { actorMayOverwrite, requireObjectStore } from "./project-file-support";
import type { ProjectFileUploadRepo } from "./project-file-upload-repo";

export type CreateFileUploadDeps = FilesAccessDeps &
  StoreUsageMeteringDeps & {
    projectFileRepo: Pick<ProjectFileRepo, "findByPath" | "usageByProject">;
    projectFileUploadRepo: Pick<ProjectFileUploadRepo, "insert">;
    objectStore: ObjectStore | null;
    timeProvider: TimeProvider;
    dbExecutor?: DbExecutor | undefined;
  };

/**
 * Starts writing a file: checks access, the size limit, the overwrite rule
 * and `ifRevision`, the project's file cap and the org's storage cap, then
 * records a pending upload and mints a presigned PUT for its own object
 * key. Nothing changes until {@link recordFileUpload}; an upload that is
 * never recorded is pruned with its object.
 */
export const createFileUpload = async (
  actor: FilesActor,
  input: CreateFileUploadInput,
  deps: CreateFileUploadDeps,
): Promise<FileUploadContract> => {
  const parsed = createFileUploadInputSchema.parse(input);
  const projectId = parseUuidV7(parsed.projectId);
  const path = parseProjectFilePath(parsed.path);
  assertFileSizeAllowed(parsed.sizeBytes);
  const writer = await requireFilesAccess(
    actor,
    projectId,
    path,
    "write",
    deps,
    deps.dbExecutor,
  );
  const objectStore = requireObjectStore(deps.objectStore);

  const existing = await deps.projectFileRepo.findByPath(
    projectId,
    path,
    deps.dbExecutor,
  );
  assertMayWrite(existing, {
    path,
    overwrite: actorMayOverwrite(actor, path),
    ifRevision: parsed.ifRevision,
  });

  const now = deps.timeProvider.now();
  const plan = await loadStorePlan(projectId, now, deps, deps.dbExecutor);
  if (!existing) {
    const usage = await deps.projectFileRepo.usageByProject(
      projectId,
      deps.dbExecutor,
    );
    const maxFiles = plan.limits.maxProjectFilesPerProject;
    if (maxFiles !== null && !plan.limits.allowsProjectFiles(usage.files, 1)) {
      throw new FilesProjectFullError(usage.files, maxFiles);
    }
  }
  const addBytes = parsed.sizeBytes - (existing?.sizeBytes ?? 0);
  if (addBytes > 0) {
    const allowed = await ensureUsageAllowed(
      plan.orgId,
      "storage",
      { addBytes },
      {
        usageMeterRepo: deps.usageMeterRepo,
        timeProvider: deps.timeProvider,
        dbExecutor: deps.dbExecutor,
      },
    );
    if (!allowed.ok) {
      throw allowed.error;
    }
  }

  const uploadId = createUuidV7();
  const fileId = existing?.id ?? createUuidV7();
  const objectKey = projectFileObjectKey(projectId, fileId, uploadId);
  await deps.projectFileUploadRepo.insert(
    {
      id: uploadId,
      projectId,
      fileId,
      path,
      objectKey,
      contentType: parsed.contentType ?? null,
      sizeBytes: parsed.sizeBytes,
      ifRevision: parsed.ifRevision ?? null,
      createdByUserId: writer.updatedByUserId,
      createdByTaskRunId: writer.updatedByTaskRunId,
      createdAt: now,
      expiresAt: new Date(
        now.getTime() + FILE_UPLOAD_RECORD_WINDOW_SECONDS * 1000,
      ),
    },
    deps.dbExecutor,
  );

  const uploadUrl = await objectStore.getPresignedPutUrl(
    objectKey,
    FILE_UPLOAD_URL_EXPIRES_IN_SECONDS,
    parsed.contentType,
  );
  if (uploadUrl === null) {
    throw new ConfigurationError(
      "Object storage cannot mint presigned upload URLs",
      "OBJECT_STORAGE_PRESIGN_UNSUPPORTED",
    );
  }
  return {
    uploadId,
    uploadUrl,
    expiresInSeconds: FILE_UPLOAD_URL_EXPIRES_IN_SECONDS,
  };
};
