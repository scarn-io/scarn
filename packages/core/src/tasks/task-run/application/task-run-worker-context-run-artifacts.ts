import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { TaskRunArtifacts, TaskRunRepo } from "./task-run-repo";

/** Reads an earlier run's artifacts by id; null when there is no such run. */
export type LoadRunArtifacts = (
  taskRunId: UuidV7,
) => Promise<TaskRunArtifacts | null>;

/**
 * `taskRunRepo.loadArtifacts`, reading each run at most once for the life of
 * the returned function. One worker-context request makes one, so steering
 * and session restore share the reads of the previous run.
 */
export const memoizedRunArtifacts = (
  taskRunRepo: Pick<TaskRunRepo, "loadArtifacts">,
): LoadRunArtifacts => {
  const loaded = new Map<UuidV7, Promise<TaskRunArtifacts | null>>();
  return (taskRunId) => {
    const cached = loaded.get(taskRunId);
    if (cached) {
      return cached;
    }
    const loading = taskRunRepo.loadArtifacts(taskRunId);
    loaded.set(taskRunId, loading);
    return loading;
  };
};
