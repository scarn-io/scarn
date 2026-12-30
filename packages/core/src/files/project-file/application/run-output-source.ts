import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import type { ArtifactBundleRepo } from "@scarn/core/tasks/task-artifact/application/artifact-bundle-repo";
import type { ArtifactRepo } from "@scarn/core/tasks/task-artifact/application/artifact-repo";
import type { ArtifactContract } from "@scarn/core/tasks/task-artifact/contracts/task-artifact-contracts";
import { bundleRelativePath } from "@scarn/core/tasks/task-artifact/domain/artifact-bundle";
import { isRunOutputExpired } from "../../run-outputs/domain/run-output";
import {
  FilesSourceExpiredError,
  FilesSourceNotReadyError,
} from "../domain/project-file";
import type { ProjectFilePath } from "../contracts/project-file-path";
import {
  artifactSavePath,
  bundleMemberSavePath,
} from "../domain/run-output-save";

export type RunOutputSourceDeps = {
  artifactRepo: Pick<ArtifactRepo, "findWithRunContextById">;
  artifactBundleRepo: Pick<
    ArtifactBundleRepo,
    "findByIdIncludingDeleted" | "listMembers"
  >;
  dbExecutor?: DbExecutor | undefined;
};

/** One stored object to copy, and the file path it is saved to. */
export type RunOutputCopy = {
  path: ProjectFilePath;
  sourceObjectKey: string;
  sizeBytes: number;
  contentType: string | null;
};

export type RunOutputSource = {
  taskRunId: UuidV7;
  copies: RunOutputCopy[];
};

const storedObjectKey = (
  artifact: Pick<ArtifactContract, "id" | "objectKey" | "createdAt">,
  now: Date,
  sourceId: string,
): string => {
  if (
    artifact.objectKey === null ||
    isRunOutputExpired(
      { createdAt: new Date(artifact.createdAt), stored: true },
      now,
    )
  ) {
    throw new FilesSourceExpiredError(sourceId);
  }
  return artifact.objectKey;
};

/**
 * The files Save to Files writes for an artifact or a bundle of `projectId`,
 * each with the object to copy. A deleted output, or one of another
 * project, is not found; an expired one is `FILES_SOURCE_EXPIRED`; a bundle
 * that isn't `ready` is `FILES_SOURCE_NOT_READY`. Destination paths are
 * validated here, before anything is copied.
 */
export const resolveRunOutputSource = async (
  projectId: UuidV7,
  source: { artifactId?: string | undefined; bundleId?: string | undefined },
  destination: string,
  now: Date,
  deps: RunOutputSourceDeps,
): Promise<RunOutputSource> => {
  if (source.artifactId !== undefined) {
    const artifactId = parseUuidV7(source.artifactId);
    const artifact = await deps.artifactRepo.findWithRunContextById(
      artifactId,
      deps.dbExecutor,
    );
    if (
      !artifact ||
      artifact.projectId !== projectId ||
      artifact.deletedAt !== null
    ) {
      throw new ResourceNotFoundError("Artifact", artifactId);
    }
    return {
      taskRunId: parseUuidV7(artifact.taskRunId),
      copies: [
        {
          path: artifactSavePath(destination, artifact.relativeStorePath),
          sourceObjectKey: storedObjectKey(artifact, now, artifactId),
          sizeBytes: artifact.sizeBytes ?? 0,
          contentType: artifact.contentType,
        },
      ],
    };
  }

  const bundleId = parseUuidV7(source.bundleId ?? "");
  const bundle = await deps.artifactBundleRepo.findByIdIncludingDeleted(
    bundleId,
    deps.dbExecutor,
  );
  if (!bundle || bundle.projectId !== projectId || bundle.deletedAt !== null) {
    throw new ResourceNotFoundError("Artifact bundle", bundleId);
  }
  if (bundle.expiredAt !== null) {
    throw new FilesSourceExpiredError(bundleId);
  }
  if (bundle.status !== "ready") {
    throw new FilesSourceNotReadyError(bundleId, bundle.status);
  }
  const members = await deps.artifactBundleRepo.listMembers(
    bundleId,
    deps.dbExecutor,
  );
  const copies = members.flatMap((member): RunOutputCopy[] => {
    const memberPath = bundleRelativePath(
      bundle.rootPath,
      member.relativeStorePath,
    );
    if (memberPath === null) {
      return [];
    }
    return [
      {
        path: bundleMemberSavePath(destination, memberPath),
        sourceObjectKey: storedObjectKey(member, now, bundleId),
        sizeBytes: member.sizeBytes ?? 0,
        contentType: member.contentType,
      },
    ];
  });
  if (copies.length === 0) {
    throw new FilesSourceExpiredError(bundleId);
  }
  return {
    taskRunId: bundle.taskRunId,
    copies: copies.sort((a, b) => (a.path < b.path ? -1 : 1)),
  };
};
