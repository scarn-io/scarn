import { ResourceOwnershipError } from "@scarn/core/lib/errors";
import type { TaskRunRepo } from "@scarn/core/tasks/task-run/application/task-run-repo";
import {
  getTaskRunInputSchema,
  type GetTaskRunInput,
} from "@scarn/core/tasks/task-run/contracts/task-run-contracts";
import { storeGrantsOf } from "@scarn/core/tasks/task/domain/grants";
import {
  taskRunStoreApplyInputSchema,
  taskRunStoreGetInputSchema,
  taskRunStoreListInputSchema,
  type AppliedStoreWritesContract,
  type StoreEntryPageContract,
  type TaskRunStoreApplyInput,
  type TaskRunStoreEntryContract,
  type TaskRunStoreGetInput,
  type TaskRunStoreListInput,
} from "../contracts/store-entry-contracts";
import type { StoreActor } from "../domain/store-actor";
import {
  applyStoreWrites,
  type ApplyStoreWritesDeps,
} from "./apply-store-writes";
import { countStoreCall, type CountStoreCallDeps } from "./count-store-call";
import { getStoreEntry, type GetStoreEntryDeps } from "./get-store-entry";
import {
  listStoreEntries,
  type ListStoreEntriesDeps,
} from "./list-store-entries";

export type TaskRunStoreDeps = Omit<CountStoreCallDeps, "taskRunRepo"> &
  GetStoreEntryDeps &
  ListStoreEntriesDeps &
  ApplyStoreWritesDeps & {
    taskRunRepo: Pick<TaskRunRepo, "countStoreCall" | "loadWorkItemAccess">;
  };

type TaskRunStoreActor = Extract<StoreActor, { kind: "taskRun" }>;

/**
 * Counts one store call of the run under `claimToken` and returns the actor
 * to make it as: the run's project, claiming user and its Task's store
 * grants. Counting checks the claim in the same statement, so a run that no
 * longer holds it is refused (409) before anything is read or written.
 */
const taskRunStoreActor = async (
  taskRunIdInput: GetTaskRunInput,
  claimToken: string,
  deps: TaskRunStoreDeps,
): Promise<TaskRunStoreActor> => {
  const taskRunId = getTaskRunInputSchema.parse(taskRunIdInput);
  await countStoreCall(taskRunId, claimToken, deps);
  const access = await deps.taskRunRepo.loadWorkItemAccess(
    taskRunId,
    deps.dbExecutor,
  );
  if (!access || access.task.projectId !== access.run.projectId) {
    throw new ResourceOwnershipError("Task", taskRunId);
  }
  return {
    kind: "taskRun",
    taskRunId,
    projectId: access.run.projectId,
    claimedByUserId: access.run.claimedByUserId,
    grants: storeGrantsOf(access.task.grants),
  };
};

/** A running step's `get`: the live entry, or null when missing or expired. */
export const getTaskRunStoreEntry = async (
  taskRunId: GetTaskRunInput,
  input: TaskRunStoreGetInput,
  deps: TaskRunStoreDeps,
): Promise<TaskRunStoreEntryContract> => {
  const { claimToken, namespace, key } =
    taskRunStoreGetInputSchema.parse(input);
  const actor = await taskRunStoreActor(taskRunId, claimToken, deps);
  return {
    entry: await getStoreEntry(
      actor,
      { projectId: actor.projectId, namespace, key },
      deps,
    ),
  };
};

/** A running step's `list`: a page of one namespace's live entries. */
export const listTaskRunStoreEntries = async (
  taskRunId: GetTaskRunInput,
  input: TaskRunStoreListInput,
  deps: TaskRunStoreDeps,
): Promise<StoreEntryPageContract> => {
  const { claimToken, ...page } = taskRunStoreListInputSchema.parse(input);
  const actor = await taskRunStoreActor(taskRunId, claimToken, deps);
  return await listStoreEntries(
    actor,
    { ...page, projectId: actor.projectId },
    deps,
  );
};

/**
 * A running step's `apply`: one namespace's sets and deletes, all or
 * nothing, committed before it returns and kept if the run later fails.
 */
export const applyTaskRunStoreWrites = async (
  taskRunId: GetTaskRunInput,
  input: TaskRunStoreApplyInput,
  deps: TaskRunStoreDeps,
): Promise<AppliedStoreWritesContract> => {
  const { claimToken, ...writes } = taskRunStoreApplyInputSchema.parse(input);
  const actor = await taskRunStoreActor(taskRunId, claimToken, deps);
  return await applyStoreWrites(
    actor,
    {
      projectId: actor.projectId,
      namespace: writes.namespace,
      set: writes.set ?? {},
      delete: writes.delete ?? {},
    },
    deps,
  );
};
