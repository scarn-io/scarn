/**
 * Steering (decisions 19–20 of `docs/plans/conversations-never-end.md`): a
 * message sent to a step visit reruns it in the steered Task's conversation.
 * `lockSteeredConversation` runs before the pipeline run is locked, in the
 * order a worker's yield or completion locks (runs, Task, conversation);
 * `prepareSteer` runs under the run's lock, before anything is superseded.
 */
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  CoreValidationError,
  InvariantViolationError,
  ResourceNotFoundError,
} from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { cancelStandalone } from "@scarn/core/tasks/task/application/cancel-task";
import { isTaskEnded } from "@scarn/core/tasks/task/application/on-task-ended";
import {
  ConcurrencyGroupFullError,
  scopedToTask,
} from "@scarn/core/tasks/task/application/task-group";
import { findOrOpenTaskConversation } from "@scarn/core/tasks/task/application/task-conversation";
import type { TaskPipelineRunPort } from "@scarn/core/tasks/task/application/task-pipeline-run-port";
import type { TaskEntity } from "@scarn/core/tasks/task/domain/task-entity";
import type { PipelineRunEntity } from "../domain/pipeline-run-entity";
import type {
  AdvanceError,
  LoadedRun,
  SteerContext,
} from "./advance-pipeline-run";
import type { PipelineRunCommandDeps } from "./command-pipeline-run";

/** The steered visit's Task and the conversation it's in, both locked. */
export type SteeredConversation = {
  visitId: UuidV7;
  steeredTaskId: UuidV7;
  conversationId: UuidV7;
};

/** Locks the open runs of a Task with no conversation, then the Task. */
const lockLoneTask = async (
  taskId: UuidV7,
  deps: PipelineRunCommandDeps,
  tx: DbExecutor,
): Promise<void> => {
  const runs = await deps.taskRunRepo.listByTaskId(taskId, tx);
  for (const run of runs.filter((each) => !each.hasOutcome())) {
    await deps.taskRunRepo.lock(run.id, tx);
  }
};

/**
 * Finds the visit's Task and locks it with its conversation, opening one
 * (`idle`, the Task joined) when it never handed over. Null for a visit
 * that isn't a step's: `rerunFrom` refuses messages to it. A step visit
 * that never started a Task has nothing to steer.
 */
export const lockSteeredConversation = async (
  run: PipelineRunEntity,
  visitId: UuidV7,
  deps: PipelineRunCommandDeps,
  tx: DbExecutor,
): Promise<Result<SteeredConversation | null, AdvanceError>> => {
  const history = await deps.pipelineRunRepo.loadHistory(run.id, tx);
  const visit = history.visits.find((each) => each.id === visitId);
  if (!visit) {
    return Result.err(new ResourceNotFoundError("Node visit", visitId));
  }
  if (visit.nodeKind !== "step") {
    return Result.ok(null);
  }
  if (!visit.taskId) {
    return Result.err(
      new CoreValidationError(
        "This step never started a Task to steer; retry it instead",
        "PIPELINE_RUN_STEER_NO_TASK",
      ),
    );
  }
  const unlocked = await deps.taskRepo.load(visit.taskId, tx);
  if (unlocked?.conversationId) {
    await deps.taskRunRepo.lockByConversationId(unlocked.conversationId, tx);
    await deps.taskRepo.lockByConversationId(unlocked.conversationId, tx);
  } else {
    await lockLoneTask(visit.taskId, deps, tx);
  }
  const task = await deps.taskRepo.lock(visit.taskId, tx);
  if (!task) {
    throw new InvariantViolationError(
      `Task ${visit.taskId} of visit ${visitId} is missing`,
      "PIPELINE_RUN_TASK_MISSING",
    );
  }
  const { conversation } = await findOrOpenTaskConversation(
    task,
    deps,
    deps.timeProvider.now(),
    tx,
  );
  return Result.ok({
    visitId: visit.id,
    steeredTaskId: task.id,
    conversationId: conversation.id,
  });
};

/**
 * Refuses the steer with `ConcurrencyGroupFullError` when its Task would
 * find a group of its step full with no waiting room, counting the
 * conversation's live Tasks, which the steer cancels, as gone.
 */
const refuseWhenGroupFull = async (
  { run, version, history, tx }: LoadedRun,
  visitId: UuidV7,
  leaving: readonly TaskEntity[],
  deps: PipelineRunCommandDeps,
): Promise<void> => {
  const visit = history.visits.find((each) => each.id === visitId);
  const node = visit ? version.definitionJson.nodes[visit.nodeId] : undefined;
  const stepDefinitionId =
    node?.kind === "step" ? version.stepDefinitionIdFor(node.step) : null;
  const step = stepDefinitionId
    ? await deps.stepDefinitionRepo.load(stepDefinitionId, tx)
    : null;
  if (!step) {
    return;
  }
  const memberships = await deps.taskGroup.groupsOf(
    {
      projectId: run.projectId,
      workItemId: run.workItemId,
      pipelineRunId: run.id,
    },
    {
      step: {
        stepKey: step.key,
        concurrency: step.concurrency,
        namedGroups: step.concurrencyGroups,
      },
      schedule: null,
    },
    tx,
  );
  const arrival = await deps.taskGroup.arrive(memberships, tx, {
    leaving: leaving.map((task) => task.id),
  });
  if (arrival.decision === "drop") {
    throw new ConcurrencyGroupFullError(
      scopedToTask(arrival.group, { pipelineRunId: run.id }),
      arrival.heldBy,
      arrival.holders,
    );
  }
};

/** The steer's Task takes the conversation's turn from the Tasks it cancels. */
const steerKeepsTurn: Pick<TaskPipelineRunPort, "passConversationTurn"> = {
  passConversationTurn: () => Promise.resolve(),
};

/**
 * Under the run's lock, before `decide`: refuses a steer whose group is
 * full, then cancels the conversation's live Tasks that the rerun's
 * supersede won't (a follow-up running or waiting to start; the steered
 * Task itself when its visit has already ended). The steer Task follows the
 * conversation's Task with the newest saved session (else its newest Task
 * the steer didn't cancel: a follow-up has no turns, so it saves no session
 * before it ends), so its first run restores that session, and it takes the
 * messages a cancelled follow-up left undelivered.
 */
export const prepareSteer = async (
  loaded: LoadedRun,
  steered: SteeredConversation,
  quoteText: string | null,
  deps: PipelineRunCommandDeps,
): Promise<SteerContext> => {
  const { tx } = loaded;
  const visit = loaded.history.visits.find(
    (each) => each.id === steered.visitId,
  );
  if (visit?.nodeKind !== "step" || visit.taskId !== steered.steeredTaskId) {
    throw new InvariantViolationError(
      `Visit ${steered.visitId} no longer has Task ${steered.steeredTaskId}`,
      "PIPELINE_RUN_STEER_TASK_CHANGED",
    );
  }
  const live = await deps.taskRepo.listLiveByConversationId(
    steered.conversationId,
    tx,
  );
  await refuseWhenGroupFull(loaded, steered.visitId, live, deps);
  const cancelled = new Set<UuidV7>();
  // Newest first, so ending a turn starts no follow-up that waits for it.
  for (const { id } of [...live].reverse()) {
    if (id === steered.steeredTaskId && visit.isOpen) {
      continue;
    }
    const task = await deps.taskRepo.lock(id, tx);
    if (!task || isTaskEnded(task)) {
      continue;
    }
    if (task.id !== steered.steeredTaskId) {
      cancelled.add(task.id);
    }
    await cancelStandalone(
      task,
      {
        ...deps,
        endedTaskSessions: loaded.endedTaskSessions,
        taskPipelineRun: steerKeepsTurn,
      },
      tx,
    );
  }
  const scope = { conversationId: steered.conversationId };
  const newestSession = (
    await deps.taskRunRepo.listSavedSessions(scope, tx)
  ).at(-1);
  const taskIds = await deps.taskRepo.listIdsByConversationId(
    steered.conversationId,
    tx,
  );
  return {
    conversationId: steered.conversationId,
    previousTaskId:
      newestSession?.taskId ??
      taskIds.filter((id) => !cancelled.has(id)).at(-1) ??
      steered.steeredTaskId,
    quoteText,
  };
};
