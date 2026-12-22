import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { RunOutputsEntry } from "../../run-outputs/application/run-outputs-repo";
import type { RunOutputPlace } from "../../run-outputs/domain/run-output";
import type { ProjectFileEntity } from "../../project-file/domain/project-file";

/** A run output whose path matched, with where it sits under `/runs`. */
export type RunOutputSearchHit = Omit<
  Extract<RunOutputsEntry, { type: "output" }>,
  "type" | "name"
> & { place: RunOutputPlace };

/** A project file whose indexed content matched, with the text around the match. */
export type ContentSearchHit = { file: ProjectFileEntity; snippet: string };

/**
 * Name, path and content search over a project's Files. Path matching
 * ignores case and finds `q` anywhere in the path; `q` is taken literally.
 */
export interface FilesSearchRepo {
  /**
   * Project files whose indexed content holds every word of `q` as a word
   * prefix, ignoring case, and whose path does not contain `q` (those are
   * `searchFiles` hits); by path in byte order. Only content indexed at the
   * file's current revision counts.
   */
  searchContent(
    projectId: UuidV7,
    q: string,
    options: { afterPath?: string | undefined; limit: number },
    dbExecutor?: DbExecutor,
  ): Promise<ContentSearchHit[]>;

  /** Project files whose path contains `q`, by path in byte order. */
  searchFiles(
    projectId: UuidV7,
    q: string,
    options: { afterPath?: string | undefined; limit: number },
    dbExecutor?: DbExecutor,
  ): Promise<ProjectFileEntity[]>;

  /**
   * Non-deleted run outputs whose path inside their run contains `q`,
   * newest first, ties by id. Expired ones are included.
   */
  searchRunOutputs(
    projectId: UuidV7,
    q: string,
    options: {
      after?: { createdAt: Date; id: string } | undefined;
      limit: number;
    },
    dbExecutor?: DbExecutor,
  ): Promise<RunOutputSearchHit[]>;
}
