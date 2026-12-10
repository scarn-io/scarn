import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { ConversationRepo } from "@scarn/core/conversations/conversation/application/conversation-repo";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  CoreValidationError,
  InvariantViolationError,
  ResourceNotFoundError,
} from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import {
  buildAbandonedTaskRunError,
  buildTimedOutTaskRunError,
} from "@scarn/core/tasks/task-run/application/task-run-claim-helpers";
import type { TaskRunRepo } from "@scarn/core/tasks/task-run/application/task-run-repo";
import type { TaskRunEntity } from "@scarn/core/tasks/task-run/domain/task-run-entity";
import type { WorkNotifier } from "@scarn/core/tasks/task-run/application/work-notifier";
import type { WorkItemBlockRepo } from "@scarn/core/work-items/work-item-block/application/work-item-block-repo";
import {
  retryTaskInputSchema,
  type RetryTaskInput,
  type RetriedTaskContract,
} from "../contracts/task-contracts";
import {
  assertTaskRetryable,
  retryTaskAttempt,
  taskForRetry,
} from "../domain/retry-task-attempt";
import { compareRunPlace } from "../domain/task-run-place";
import type { TaskGroup } from "./task-group";
import type { TaskPipelineRunPort } from "./task-pipeline-run-port";
import type { TaskRepo } from "./task-repo";

export type RetryTaskDeps = {
  userAuthz: UserAuthorizationService;
  taskRepo: TaskRepo;
  taskRunRepo: Pick<TaskRunRepo, "listByTaskId" | "create" | "save">;
  conversationRepo: Pick<ConversationRepo, "lock" | "save">;
  taskPipelineRun: Pick<TaskPipelineRunPort, "findForTask">;
  taskGroup: Pick<TaskGroup, "reacquire">;
  workItemBlockRepo: Pick<WorkItemBlockRepo, "listIdsWithOpenBlockers">;
  timeProvider: TimeProvider;
  workNotifier: WorkNotifier;
  dbExecutor?: DbExecutor | undefined;
};

/**
 * Saves a run whose deadline or lease lapsed while its row still says
 * `running` as `timeout` or `abandoned` (timeout wins ties, as when read),
 * so the stored row matches what people see and frees the one-live-run
 * index for the retry. Returns any other run unchanged.
 */
const storeLapse = async (
  run: TaskRunEntity,
  taskRunRepo: Pick<TaskRunRepo, "save">,
  now: Date,
  tx: DbExecutor,
): Promise<TaskRunEntity> => {
  if (run.persistedStatus !== "running" || run.hasOutcome()) {
    return run;
  }
  if (run.status === "timeout") {
    return await taskRunRepo.save(
      run.failWith("timeout", buildTimedOutTaskRunError(run, now), now),
      tx,
    );
  }
  if (run.status === "abandoned") {
    return await taskRunRepo.save(
      run.failWith("abandoned", buildAbandonedTaskRunError(run, now), now),
      tx,
    );
  }
  return run;
};

/**
 * A person's Retry (decision 6 of `docs/plans/conversations-never-end.md`):
 * attempt n+1 of a failed or cancelled standalone Task's last turn,
 * atomically reacquiring its concurrency group places. A succeeded Task
 * isn't retried (`TASK_NOT_RETRYABLE`); a person writes again instead, which
 * starts a follow-up. A pipeline-owned Task is rerun or steered
 * (`TASK_RETRY_PIPELINE_OWNED`). The retry writes no conversation message.
 */
export const retryTask = async (
  input: RetryTaskInput,
  deps: RetryTaskDeps,
): Promise<Result<RetriedTaskContract, ResourceNotFoundError>> => {
  const { taskId, expectedLatestRunId } = retryTaskInputSchema.parse(input);
  const db = deps.dbExecutor ?? getDb();
  return await db.transaction(async (tx) => {
    const task = await deps.taskRepo.lock(taskId, tx);
    if (!task) {
      return Result.err(new ResourceNotFoundError("Task", taskId));
    }
    await deps.userAuthz.requireProjectPermission({
      projectId: task.projectId,
      permission: "executions:write",
      dbExecutor: tx,
    });
    if (await deps.taskPipelineRun.findForTask(task.id, tx)) {
      throw new CoreValidationError(
        "Pipeline-owned Tasks cannot be retried directly; rerun the pipeline instead",
        "TASK_RETRY_PIPELINE_OWNED",
      );
    }
    const listed = await deps.taskRunRepo.listByTaskId(task.id, tx);
    const seen = [...listed].sort(compareRunPlace).at(-1) ?? null;
    const now = deps.timeProvider.now();
    assertTaskRetryable(
      taskForRetry(task, seen, now),
      seen,
      expectedLatestRunId,
    );
    const latest =
      seen === null ? null : await storeLapse(seen, deps.taskRunRepo, now, tx);
    const runs = listed.map((run) => (run.id === latest?.id ? latest : run));
    await deps.taskGroup.reacquire(task, tx);
    const blocked =
      runs.length === 0 &&
      task.workItemId !== null &&
      (
        await deps.workItemBlockRepo.listIdsWithOpenBlockers(
          [task.workItemId],
          tx,
        )
      ).length > 0;
    const retried = retryTaskAttempt(
      task,
      runs,
      expectedLatestRunId,
      blocked,
      now,
    );
    if (task.conversationId !== null) {
      const conversation = await deps.conversationRepo.lock(
        task.conversationId,
        tx,
      );
      if (!conversation) {
        throw new InvariantViolationError(
          `Conversation ${task.conversationId} of Task ${task.id} is missing`,
          "TASK_CONVERSATION_MISSING",
        );
      }
      await deps.conversationRepo.save(conversation.reopenForRetry(now), tx);
    }
    if (retried.run !== null) {
      const run = await deps.taskRunRepo.create(retried.run, tx);
      deps.workNotifier.enqueued(run.projectId);
    }
    await deps.taskRepo.save(retried.task, tx);
    return Result.ok({ taskId: task.id, taskRunId: retried.run?.id ?? null });
  });
};
