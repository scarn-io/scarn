/**
 * What a person's action on a waiting Task shares: replying, continuing and
 * deciding a grant request all resume it with a `continuation` run.
 */
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  CoreValidationError,
  InvariantViolationError,
} from "@scarn/core/lib/errors";
import type { UsernameReader } from "@scarn/core/organizations/organization/application/username-reader";
import type { ConversationWriteDeps } from "@scarn/core/conversations/conversation/application/conversation-messages";
import type { GrantRequestRepo } from "@scarn/core/tasks/grant-request/application/grant-request-repo";
import { markGrantRequestUnanswered } from "@scarn/core/tasks/grant-request/domain/grant-request";
import type { TaskRunRepo } from "@scarn/core/tasks/task-run/application/task-run-repo";
import type { WorkNotifier } from "@scarn/core/tasks/task-run/application/work-notifier";
import type { TaskRunEntity } from "@scarn/core/tasks/task-run/domain/task-run-entity";
import { latestBaseCommit, reportedHead } from "../domain/base-commit";
import { latestEnvironmentVersion } from "../domain/environment-version";
import type { TaskEntity } from "../domain/task-entity";
import { compareRunPlace } from "../domain/task-run-place";
import type { OnTaskEndedDeps } from "./on-task-ended";
import type { TaskOutcomePort } from "./task-outcome-port";
import type { TaskPipelineRunPort } from "./task-pipeline-run-port";
import type { TaskRepo } from "./task-repo";

export type ActOnTaskDeps = ConversationWriteDeps & {
  taskRepo: TaskRepo;
  grantRequestRepo: Pick<
    GrantRequestRepo,
    "load" | "findPendingByTaskId" | "save"
  >;
  taskRunRepo: Pick<
    TaskRunRepo,
    | "listByTaskId"
    | "listOutlinesByTaskId"
    | "create"
    | "clearSessions"
    | "listSavedSessions"
  >;
  orgRepo?: OnTaskEndedDeps["orgRepo"];
  domainEventDispatcher?: OnTaskEndedDeps["domainEventDispatcher"];
  usernameReader: UsernameReader;
  taskOutcomePort: TaskOutcomePort;
  taskPipelineRun: TaskPipelineRunPort;
  endedTaskSessions?: OnTaskEndedDeps["endedTaskSessions"];
  taskGroup: OnTaskEndedDeps["taskGroup"];
  slackThreadReply: OnTaskEndedDeps["slackThreadReply"];
  workNotifier: WorkNotifier;
};

/** The conversation a person acted on. */
export type ActedOnTask = { conversationId: UuidV7 };

/** Locks the Task of `conversationId`, which must wait for a person. */
export const lockWaitingTask = async (
  conversationId: UuidV7,
  deps: Pick<ActOnTaskDeps, "taskRepo">,
  tx: DbExecutor,
): Promise<TaskEntity> => {
  const task = await deps.taskRepo.lockByConversationId(conversationId, tx);
  if (!task) {
    throw new InvariantViolationError(
      `Conversation ${conversationId} has no Task`,
      "CONVERSATION_TASK_MISSING",
    );
  }
  if (task.status !== "waiting_for_person") {
    throw new CoreValidationError(
      `Task ${task.id} isn't waiting for a person (status: ${task.status})`,
      "TASK_NOT_WAITING_FOR_PERSON",
    );
  }
  return task;
};

/** The Task's runs, oldest first. */
export const runsOf = async (
  task: TaskEntity,
  deps: ActOnTaskDeps,
  tx: DbExecutor,
) => (await deps.taskRunRepo.listByTaskId(task.id, tx)).sort(compareRunPlace);

export const latestRun = (
  task: TaskEntity,
  runs: TaskRunEntity[],
): TaskRunEntity => {
  const latest = runs.at(-1);
  if (!latest) {
    throw new InvariantViolationError(
      `Task ${task.id} waits for a person with no run`,
      "TASK_RUN_MISSING",
    );
  }
  return latest;
};

/** The acting person's username, or "Someone". */
export const actorName = async (deps: ActOnTaskDeps, tx: DbExecutor) =>
  (
    await deps.usernameReader.loadUsernamesByUserId(
      [deps.userAuthz.actorId],
      tx,
    )
  ).get(deps.userAuthz.actorId)?.username ?? "Someone";

/** What queuing a Task's next turn needs. */
export type QueueNextTurnDeps = {
  taskRepo: Pick<TaskRepo, "save">;
  grantRequestRepo: Pick<GrantRequestRepo, "findPendingByTaskId" | "save">;
  taskRunRepo: Pick<TaskRunRepo, "listOutlinesByTaskId" | "create">;
  timeProvider: ActOnTaskDeps["timeProvider"];
  workNotifier: WorkNotifier;
  taskOutcomePort: TaskOutcomePort;
};

/** Closes the Task's `pending` grant request, if any, as `unanswered`. */
const closeUnansweredRequest = async (
  task: TaskEntity,
  deps: QueueNextTurnDeps,
  tx: DbExecutor,
): Promise<void> => {
  const pending = await deps.grantRequestRepo.findPendingByTaskId(task.id, tx);
  if (pending) {
    await deps.grantRequestRepo.save(markGrantRequestUnanswered(pending), tx);
  }
};

/**
 * Queues attempt 1 of the Task's next turn, which carries on from the
 * yielded run's work branch (else the Task's first base branch), and saves
 * the Task `queued`. Returns the Task and its new run.
 */
export const queueNextTurn = async (
  task: TaskEntity,
  deps: Omit<QueueNextTurnDeps, "grantRequestRepo" | "taskOutcomePort">,
  tx: DbExecutor,
): Promise<{ task: TaskEntity; run: TaskRunEntity }> => {
  const runs = [
    ...(await deps.taskRunRepo.listOutlinesByTaskId(task.id, tx)),
  ].sort(compareRunPlace);
  const yielded = runs.at(-1);
  if (!yielded) {
    throw new InvariantViolationError(
      `Task ${task.id} waits for a person with no run`,
      "TASK_RUN_MISSING",
    );
  }
  const now = deps.timeProvider.now();
  const run = await deps.taskRunRepo.create(
    task.nextTurn(
      { taskId: task.id, turn: yielded.turn },
      {
        status: "queued",
        ...(reportedHead(yielded) ?? {
          baseBranch: yielded.workBranch ?? runs[0]?.baseBranch ?? null,
          baseCommit: latestBaseCommit(runs),
        }),
        environmentVersionId: latestEnvironmentVersion(runs),
        now,
      },
    ),
    tx,
  );
  deps.workNotifier.enqueued(run.projectId);
  return { task: await deps.taskRepo.save(task.followRun(run, now), tx), run };
};

/**
 * Queues the waiting Task's next turn (`queueNextTurn`) and tells
 * `taskOutcomePort` the Task resumed. A grant request still `pending` (the
 * person replied without deciding it) closes `unanswered`.
 */
export const resume = async (
  task: TaskEntity,
  deps: QueueNextTurnDeps,
  tx: DbExecutor,
): Promise<TaskEntity> => {
  await closeUnansweredRequest(task, deps, tx);
  const { task: resumed, run } = await queueNextTurn(task, deps, tx);
  await deps.taskOutcomePort.taskResumed(resumed, run, tx);
  return resumed;
};
