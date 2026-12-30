import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { InMemoryDomainEventDispatcher } from "@scarn/core/lib/domain-events/in-memory-domain-event-dispatcher";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import {
  loadStorePlan,
  type StoreUsageMeteringDeps,
} from "@scarn/core/store/store-entry/application/store-usage-metering";
import {
  moveProjectFilesInputSchema,
  type MovedProjectFilesContract,
  type MoveProjectFilesInput,
} from "../contracts/project-file-contracts";
import type { FilesActor } from "../domain/files-actor";
import { FilesNotFoundError } from "../domain/project-file";
import { PROJECT_FILE_LIMITS } from "../contracts/project-file-limits";
import {
  parseProjectFilePath,
  parseProjectFolderPath,
} from "../contracts/project-file-path";
import { ProjectFileMovedDomainEvent } from "../domain/project-file-moved.domain-event";
import { requireFilesAccess, type FilesAccessDeps } from "./files-access";
import type { ProjectFileRepo } from "./project-file-repo";

export type MoveProjectFilesDeps = FilesAccessDeps &
  Pick<StoreUsageMeteringDeps, "projectRepo" | "usageMeterRepo"> & {
    projectFileRepo: Pick<ProjectFileRepo, "movePrefix">;
    domainEventDispatcher: InMemoryDomainEventDispatcher;
    timeProvider: TimeProvider;
    dbExecutor?: DbExecutor | undefined;
  };

/**
 * Moves or renames a file, or a folder with everything under it, all or
 * nothing. Never replaces a file (`FILES_ALREADY_EXISTS`), never moves into
 * or out of `/runs`, and takes at most
 * {@link PROJECT_FILE_LIMITS.maxFilesPerMove} files. Ids, bytes and last
 * modified stay. A step needs `delete` on `from` and `write` on `to`.
 * Raises `project-file.moved` for each file.
 */
export const moveProjectFiles = async (
  actor: FilesActor,
  input: MoveProjectFilesInput,
  deps: MoveProjectFilesDeps,
): Promise<MovedProjectFilesContract> => {
  const parsed = moveProjectFilesInputSchema.parse(input);
  const projectId = parseUuidV7(parsed.projectId);
  const from = parseProjectFolderPath(parsed.from);
  const to = parseProjectFilePath(parsed.to);
  const db = deps.dbExecutor ?? getDb();

  const moved = await db.transaction(async (tx) => {
    await requireFilesAccess(actor, projectId, from, "delete", deps, tx);
    const writer = await requireFilesAccess(
      actor,
      projectId,
      to,
      "write",
      deps,
      tx,
    );
    const now = deps.timeProvider.now();
    const moves = await deps.projectFileRepo.movePrefix(
      tx,
      projectId,
      from,
      to,
      PROJECT_FILE_LIMITS.maxFilesPerMove,
    );
    if (moves.length === 0) {
      if ((from as string) === to) {
        return [];
      }
      throw new FilesNotFoundError(from);
    }
    const { orgId } = await loadStorePlan(projectId, now, deps, tx);
    await deps.domainEventDispatcher.publish(
      moves.map(
        (move) =>
          new ProjectFileMovedDomainEvent(
            {
              orgId,
              projectId,
              fileId: move.id,
              fromPath: move.from,
              toPath: move.to,
              movedByUserId: writer.updatedByUserId,
              movedByTaskRunId: writer.updatedByTaskRunId,
            },
            now,
          ),
      ),
      tx,
    );
    return moves;
  });
  return { moved: moved.map(({ id, from, to }) => ({ id, from, to })) };
};
