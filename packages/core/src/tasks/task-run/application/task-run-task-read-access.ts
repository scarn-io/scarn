/**
 * Who may read another Task through a running Chat's tools (decision 8 in
 * `docs/plans/assistant-step-chat.md`): the calling run holds its claim, its
 * Task is a Chat (a conversation and no work item, see
 * `docs/adr/0002-chat-is-a-task-without-work-item.md`), the user who started
 * the Chat holds `executions:read` on its project, and the requested Task is
 * in that project. A Task in another project reads as not found, so the check
 * reveals nothing outside the Chat's project.
 */
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { CoreError, ResourceNotFoundError } from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { TaskRepo } from "@scarn/core/tasks/task/application/task-repo";
import type { TaskEntity } from "@scarn/core/tasks/task/domain/task-entity";
import type { TaskRunEntity } from "../domain/task-run-entity";
import { assertClaimOwnership } from "./task-run-claim-helpers";
import type { TaskRunRepo } from "./task-run-repo";

export const TASK_RUN_NOT_A_CHAT = "TASK_RUN_NOT_A_CHAT";

export type TaskRunTaskReadAccessDeps = {
  taskRunRepo: Pick<TaskRunRepo, "load">;
  taskRepo: Pick<TaskRepo, "load">;
  timeProvider: TimeProvider;
  createUserAuthorizationService: (actorId: UuidV7) => UserAuthorizationService;
};

export type TaskRunTaskReadAccess = {
  run: TaskRunEntity;
  task: TaskEntity;
  /** The Chat's starter, to read as. */
  userAuthz: UserAuthorizationService;
};

const notAChat = (taskRunId: UuidV7, message: string) =>
  new CoreError({
    code: TASK_RUN_NOT_A_CHAT,
    message: `Task run ${taskRunId} ${message}`,
    status: 403,
  });

export const authorizeTaskRunTaskRead = async (
  taskRunId: UuidV7,
  input: { claimToken: string; taskId: UuidV7 },
  deps: TaskRunTaskReadAccessDeps,
): Promise<Result<TaskRunTaskReadAccess, ResourceNotFoundError>> => {
  const run = await deps.taskRunRepo.load(taskRunId);
  if (!run) {
    return Result.err(new ResourceNotFoundError("Task", taskRunId));
  }
  assertClaimOwnership(run, input.claimToken, deps.timeProvider.now());

  const chat = await deps.taskRepo.load(run.taskId);
  if (!chat?.conversationId || chat.workItemId !== null) {
    throw notAChat(run.id, "is not a Chat's run, so it may not read Tasks");
  }
  if (!chat.startedByUserId) {
    throw notAChat(run.id, "belongs to a Chat with no starter");
  }
  const userAuthz = deps.createUserAuthorizationService(chat.startedByUserId);
  await userAuthz.requireProjectPermission({
    projectId: run.projectId,
    permission: "executions:read",
  });

  const task = await deps.taskRepo.load(input.taskId);
  if (!task || task.projectId !== run.projectId) {
    return Result.err(new ResourceNotFoundError("Task", input.taskId));
  }
  return Result.ok({ run, task, userAuthz });
};
