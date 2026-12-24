import {
  ResourceNotFoundError,
  ResourceOwnershipError,
} from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import {
  getTaskRunInputSchema,
  taskRunClaimCommandInputSchema,
  type GetTaskRunInput,
  type TaskRunClaimCommandInput,
  type TaskRunContract,
} from "../contracts/task-run-contracts";
import { assertClaimOwnership } from "./task-run-claim-helpers";
import { taskRunEntityToContract } from "./task-run-contract-mapper";
import type { TaskRunRepo } from "./task-run-repo";

/**
 * A worker reports that its runtime is ready to start the run, so the
 * Environments page can measure start time: the run stores
 * `runtimeStartMs` (ready − claimed) when the runtime is first reported
 * ready, and keeps it after the claim is released. Only the first report
 * under a claim is stored; later ones return the run
 * unchanged. Needs the live claim, so a lost claim gets a 409.
 */
export const markTaskRunRuntimeReady = async (
  taskIdInput: GetTaskRunInput,
  input: TaskRunClaimCommandInput,
  {
    userAuthz,
    taskRunRepo,
    timeProvider,
  }: {
    userAuthz: UserAuthorizationService;
    taskRunRepo: Pick<TaskRunRepo, "load" | "markRuntimeReady">;
    timeProvider: TimeProvider;
  },
): Promise<Result<TaskRunContract, ResourceNotFoundError>> => {
  const taskRunId = getTaskRunInputSchema.parse(taskIdInput);
  const parsed = taskRunClaimCommandInputSchema.parse(input);
  const run = await taskRunRepo.load(taskRunId);
  if (!run) {
    return Result.err(new ResourceNotFoundError("Task", taskRunId));
  }
  await userAuthz.requireProjectPermission({
    projectId: run.projectId,
    permission: "executions:write",
  });
  const now = timeProvider.now();
  // The domain rule (first report wins) is `markRuntimeReady` on the entity;
  // the repo applies it atomically so concurrent calls can't overwrite it.
  assertClaimOwnership(run, parsed.claimToken, now);

  const updated = await taskRunRepo.markRuntimeReady(
    run.id,
    parsed.claimToken,
    now,
  );
  if (!updated) {
    throw new ResourceOwnershipError("Task", run.id);
  }
  return Result.ok(taskRunEntityToContract(updated));
};
