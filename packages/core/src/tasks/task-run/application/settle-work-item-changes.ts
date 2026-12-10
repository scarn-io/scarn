import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { CoreError } from "@scarn/core/lib/errors";
import {
  applyWorkItemChanges,
  type ApplyWorkItemChangesDeps,
} from "@scarn/core/tasks/task/application/apply-work-item-changes";
import {
  validateWorkItemChanges,
  WORK_ITEM_CHANGE_NOT_NATIVE,
} from "@scarn/core/tasks/task/application/validate-work-item-changes";
import {
  MAX_WORK_ITEM_CHANGES,
  type WorkItemChange,
} from "@scarn/core/tasks/task/contracts/work-item-change-contracts";
import {
  TASK_ERROR_NAMES,
  type NamedError,
} from "@scarn/core/tasks/task/domain/run-error";
import type { TaskEntity } from "@scarn/core/tasks/task/domain/task-entity";
import type { TaskRunEntity } from "../domain/task-run-entity";
import {
  requireClaimingUserProjectPermission,
  type ClaimingUserDeps,
} from "./task-run-claim-helpers";

export type SettleWorkItemChangesDeps = ApplyWorkItemChangesDeps &
  ClaimingUserDeps;

/**
 * Runs `check`, a check or application of work item changes. Returns null
 * when it passed, or the named error a run fails with when it refused them:
 * `Scarn.WorkItemNotNative` or `Scarn.WorkItemChangesInvalid`. Errors that
 * aren't a refusal (a database failure) throw.
 */
export const workItemChangesRefusal = async (
  check: () => Promise<void>,
): Promise<NamedError | null> => {
  try {
    await check();
    return null;
  } catch (error) {
    if (!(error instanceof CoreError) || error.status >= 500) {
      throw error;
    }
    return {
      name:
        error.code === WORK_ITEM_CHANGE_NOT_NATIVE
          ? TASK_ERROR_NAMES.workItemNotNative
          : TASK_ERROR_NAMES.workItemChangesInvalid,
      message: error.message,
    };
  }
};

/** The refusal of a Task holding more than `MAX_WORK_ITEM_CHANGES` changes. */
export const tooManyWorkItemChanges = (count: number): NamedError => ({
  name: TASK_ERROR_NAMES.workItemChangesInvalid,
  message: `The Task would hold ${String(count)} work item changes; at most ${String(MAX_WORK_ITEM_CHANGES)} apply`,
});

/**
 * Applies a succeeded run's work item changes in `tx`, once its log is kept,
 * as the user who claimed the run: the ones its Task (`task`, locked by the
 * caller) held from earlier hand-overs, then `changes`, and the Task stops
 * holding them. Returns the Task as it now is, with a null `refusal` when
 * they applied, or the named error the run fails with instead:
 * `Scarn.LogArchiveFailed` when the archive wasn't written,
 * `Scarn.WorkItemChangesInvalid` when there are more than
 * `MAX_WORK_ITEM_CHANGES`, or the refusal of a change
 * (`workItemChangesRefusal`). The changes apply in a savepoint, so a refused
 * one leaves nothing behind.
 *
 * The claiming user must still hold `work-items:write`: the step's grants
 * only narrow what that user may do. A user who lost it since the claim
 * fails the run with `Scarn.WorkItemChangesInvalid` rather than having the
 * changes dropped while the run reports success.
 */
export const settleWorkItemChanges = async (
  run: TaskRunEntity,
  task: TaskEntity,
  changes: WorkItemChange[],
  logKept: () => Promise<boolean>,
  deps: SettleWorkItemChangesDeps,
  tx: DbExecutor,
): Promise<{ refusal: NamedError | null; task: TaskEntity }> => {
  if (!(await logKept())) {
    return {
      refusal: {
        name: TASK_ERROR_NAMES.logArchiveFailed,
        message:
          "The run's log archive wasn't written, so its work item changes weren't applied",
      },
      task,
    };
  }

  const settled = [...task.heldWorkItemChanges, ...changes];
  if (settled.length > MAX_WORK_ITEM_CHANGES) {
    return { refusal: tooManyWorkItemChanges(settled.length), task };
  }

  const refusal = await workItemChangesRefusal(async () => {
    const userAuthz = await requireClaimingUserProjectPermission(
      run,
      "work-items:write",
      deps,
      tx,
    );
    await tx.transaction(async (savepoint) => {
      await applyWorkItemChanges(
        task,
        settled,
        { ...deps, userAuthz },
        savepoint,
      );
    });
  });
  if (refusal) {
    return { refusal, task };
  }
  return {
    refusal: null,
    task: await deps.taskRepo.save(
      task.clearHeldWorkItemChanges(deps.timeProvider.now()),
      tx,
    ),
  };
};

/**
 * Holds `changes` on `task` (locked by the caller) after the ones it already
 * holds, to apply when it succeeds, once they all pass
 * `validateWorkItemChanges` against its grants as they are now and stay
 * within `MAX_WORK_ITEM_CHANGES`. Returns the Task as saved with a null
 * `refusal`, or the named error the run fails with instead, holding nothing.
 */
export const holdWorkItemChanges = async (
  task: TaskEntity,
  changes: WorkItemChange[],
  now: Date,
  deps: Pick<SettleWorkItemChangesDeps, "taskRepo" | "workItemRepo">,
  tx: DbExecutor,
): Promise<{ refusal: NamedError | null; task: TaskEntity }> => {
  if (changes.length === 0) {
    return { refusal: null, task };
  }
  const held = [...task.heldWorkItemChanges, ...changes];
  if (held.length > MAX_WORK_ITEM_CHANGES) {
    return { refusal: tooManyWorkItemChanges(held.length), task };
  }
  const refusal = await workItemChangesRefusal(() =>
    validateWorkItemChanges(task, held, deps, tx),
  );
  if (refusal) {
    return { refusal, task };
  }
  return {
    refusal: null,
    task: await deps.taskRepo.save(task.holdWorkItemChanges(changes, now), tx),
  };
};
