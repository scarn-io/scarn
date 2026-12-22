import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { ResourceOwnershipError } from "@scarn/core/lib/errors";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { TaskRunRepo } from "@scarn/core/tasks/task-run/application/task-run-repo";
import {
  STORE_RUN_CALL_LIMIT,
  StoreRunCallLimitError,
} from "../domain/store-entry";

export type CountStoreCallDeps = {
  taskRunRepo: Pick<TaskRunRepo, "countStoreCall">;
  timeProvider: TimeProvider;
  dbExecutor?: DbExecutor | undefined;
};

/**
 * Counts one store call (`get`, `list` or `apply`) a Task run makes under
 * its claim, and returns the new count. Throws `StoreRunCallLimitError`
 * (429) once the attempt has made `STORE_RUN_CALL_LIMIT` calls, or
 * `ResourceOwnershipError` (409) when `claimToken` doesn't hold the run's
 * running claim. The count resets each time the run is claimed.
 */
export const countStoreCall = async (
  taskRunId: UuidV7,
  claimToken: string,
  deps: CountStoreCallDeps,
): Promise<number> => {
  const outcome = await deps.taskRunRepo.countStoreCall(
    taskRunId,
    claimToken,
    STORE_RUN_CALL_LIMIT,
    deps.timeProvider.now(),
    deps.dbExecutor,
  );
  if (outcome.ok) {
    return outcome.count;
  }
  if (outcome.reason === "limitReached") {
    throw new StoreRunCallLimitError(STORE_RUN_CALL_LIMIT);
  }
  throw new ResourceOwnershipError("Task", taskRunId);
};
