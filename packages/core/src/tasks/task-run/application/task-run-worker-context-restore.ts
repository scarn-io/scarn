import type { ObjectStore } from "@scarn/core/artifacts/object-store";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { TaskRunWorkerContextContract } from "../contracts/task-run-contracts";
import type { TaskRunEntity } from "../domain/task-run-entity";
import type { LoadRunArtifacts } from "./task-run-worker-context-run-artifacts";
import type { TaskRunRepo } from "./task-run-repo";

/**
 * Long enough to outlast workspace preparation (clone, devcontainer build)
 * between fetching the worker context and downloading the session.
 */
const DOWNLOAD_URL_EXPIRES_IN_SECONDS = 3600;

/**
 * The run whose saved session a follow-up's turn 1 restores: the newest run
 * of `followedTaskId` (the Task it follows, `tasks.previous_task_id`) still
 * holding one. Null when the follow-up follows no Task or none is kept
 * (released, or past storage retention); it then starts fresh from the
 * transcript.
 */
export const loadFollowedSessionRunId = async (
  followedTaskId: UuidV7 | null,
  taskRunRepo: Pick<TaskRunRepo, "listSavedSessions">,
): Promise<UuidV7 | null> =>
  followedTaskId === null
    ? null
    : ((await taskRunRepo.listSavedSessions({ taskId: followedTaskId })).at(-1)
        ?.id ?? null);

/**
 * Set when the run is turn _m_ > 1 and turn _m−1_'s last attempt saved its
 * session: a hand-over continued by a person, a wait whose work item is
 * ready, or any attempt of such a turn (a retry restores the same session and
 * is told the same thing, decision 7). Also set for turn 1 of a follow-up
 * (`followUp`), from the session of the Task it follows. `from` is that
 * attempt (the steering's previous run, or `loadFollowedSessionRunId`);
 * `message` is what the restored session is told next. Null for any other
 * turn-1 attempt, a rerun or a steer, which start a fresh session.
 * Null when the export is gone (cleared or past the 30-day window) or the
 * store can't presign, including when presigning throws; the worker then
 * starts a fresh session from the prompt.
 */
export const loadRestoreSession = async ({
  task,
  followUp = false,
  from,
  message,
  loadRunArtifacts,
  objectStore,
}: {
  task: Pick<TaskRunEntity, "turn">;
  followUp?: boolean | undefined;
  from: UuidV7 | null;
  message: string | null;
  loadRunArtifacts: LoadRunArtifacts;
  objectStore: ObjectStore | null | undefined;
}): Promise<TaskRunWorkerContextContract["restoreSession"]> => {
  if (
    (task.turn === 1 && !followUp) ||
    !from ||
    !objectStore ||
    message === null
  ) {
    return null;
  }
  const previous = await loadRunArtifacts(from);
  if (!previous?.sessionObjectKey) {
    return null;
  }
  const downloadUrl = await objectStore
    .getPresignedGetUrl(
      previous.sessionObjectKey,
      DOWNLOAD_URL_EXPIRES_IN_SECONDS,
    )
    .catch(() => null);
  return downloadUrl ? { downloadUrl, message } : null;
};
