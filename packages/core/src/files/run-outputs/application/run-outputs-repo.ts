import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { ArtifactKind } from "@scarn/core/tasks/task-artifact/contracts/task-artifact-contracts";

/**
 * One level of `/runs`, addressed by ids rather than display names
 * (ADR 0037 decision 11). Pipeline runs go
 * `root → pipeline → pipelineRun → step`; Task runs outside a pipeline run go
 * `root → other → otherTask → otherRun`. `folder` is a path inside the
 * step's or run's outputs, `/` for the top.
 */
export type RunOutputsLevel =
  | { kind: "root" }
  | { kind: "pipeline"; pipelineGraphId: UuidV7 }
  | { kind: "pipelineRun"; pipelineGraphId: UuidV7; pipelineRunId: UuidV7 }
  | {
      kind: "step";
      pipelineGraphId: UuidV7;
      pipelineRunId: UuidV7;
      nodeKey: string;
      folder: string;
    }
  | { kind: "other" }
  | { kind: "otherTask"; taskId: UuidV7 }
  | { kind: "otherRun"; taskId: UuidV7; taskRunId: UuidV7; folder: string };

/**
 * `name`: by rank, then name in byte order. `modified`: by rank, then newest
 * last modified first, ties by name. Ties after that go by `id`.
 */
export type RunOutputsSort = "name" | "modified";

/** Where a page ends: the last entry's sort key. */
export type RunOutputsCursor = {
  rank: number;
  name: string;
  updatedAt: Date;
  id: string;
};

type FolderStats = {
  name: string;
  /** The newest `createdAt` of any output under it, expired ones included. */
  updatedAt: Date;
  outputCount: number;
};

export type RunOutputsEntry =
  | (FolderStats & {
      type: "pipeline";
      pipelineGraphId: UuidV7;
      key: string;
    })
  | (FolderStats & { type: "other" })
  | (FolderStats & {
      type: "pipelineRun";
      pipelineRunId: UuidV7;
      startedAt: Date;
    })
  | (FolderStats & { type: "step"; nodeKey: string })
  | (FolderStats & { type: "task"; taskId: UuidV7 })
  | (FolderStats & { type: "taskRun"; taskRunId: UuidV7; startedAt: Date })
  | (FolderStats & { type: "folder"; path: string })
  | {
      type: "output";
      name: string;
      artifactId: UuidV7;
      taskRunId: UuidV7;
      relativeStorePath: string;
      sizeBytes: number | null;
      contentType: string | null;
      kind: ArtifactKind;
      createdAt: Date;
      /** False once retention cleared its bytes. */
      stored: boolean;
      bundle: { id: UuidV7; name: string } | null;
    };

export type RunOutputsPage = {
  entries: RunOutputsEntry[];
  nextAfter: RunOutputsCursor | null;
};

export interface RunOutputsRepo {
  listLevel(
    projectId: UuidV7,
    level: RunOutputsLevel,
    options: {
      after?: RunOutputsCursor | undefined;
      limit: number;
      sort: RunOutputsSort;
    },
    dbExecutor?: DbExecutor,
  ): Promise<RunOutputsPage>;
}
