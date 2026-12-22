import type { Logger } from "@scarn/observability/logging";
import type { ObjectStore } from "@scarn/core/artifacts/object-store";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { ProjectFileUploadRepo } from "./project-file-upload-repo";

export type PruneAbandonedFileUploadsDeps = {
  projectFileUploadRepo: Pick<
    ProjectFileUploadRepo,
    "lockExpired" | "deleteByIds"
  >;
  objectStore: ObjectStore | null;
  timeProvider: TimeProvider;
  logger?: Logger | undefined;
  dbExecutor?: DbExecutor | undefined;
  batchSize?: number | undefined;
  maxBatches?: number | undefined;
};

/**
 * Deletes uploads that were never recorded once their record window has
 * passed, with whatever object each one left. An upload's object is never
 * a file's current object: recording deletes the upload row in the same
 * transaction that points the file at it. A row whose object can't be
 * deleted stays for the next run.
 */
export const pruneAbandonedFileUploads = async (
  deps: PruneAbandonedFileUploadsDeps,
): Promise<{ deleted: number; failed: number }> => {
  const batchSize = deps.batchSize ?? 200;
  const maxBatches = deps.maxBatches ?? 25;
  const db = deps.dbExecutor ?? getDb();
  const { objectStore } = deps;
  const now = deps.timeProvider.now();
  const result = { deleted: 0, failed: 0 };
  if (!objectStore) {
    return result;
  }
  for (let batch = 0; batch < maxBatches; batch++) {
    const { found, deleted } = await db.transaction(async (tx) => {
      const uploads = await deps.projectFileUploadRepo.lockExpired(
        tx,
        now,
        batchSize,
      );
      const outcomes = await Promise.allSettled(
        uploads.map(async (upload) => {
          await objectStore.deleteObject(upload.objectKey);
        }),
      );
      const gone = uploads.filter(
        (_, index) => outcomes[index]?.status === "fulfilled",
      );
      for (const [index, outcome] of outcomes.entries()) {
        if (outcome.status === "rejected") {
          deps.logger?.warn(
            {
              uploadId: uploads[index]?.id,
              err: outcome.reason as Error,
            },
            "Could not delete an abandoned file upload's object; the next prune retries",
          );
        }
      }
      await deps.projectFileUploadRepo.deleteByIds(
        tx,
        gone.map((upload) => upload.id),
      );
      return { found: uploads.length, deleted: gone.length };
    });
    result.deleted += deleted;
    result.failed += found - deleted;
    if (found < batchSize || deleted < found) break;
  }
  return result;
};
