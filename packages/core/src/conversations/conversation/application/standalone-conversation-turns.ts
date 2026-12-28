import type { AnyJsonValue } from "@scarn/core/common/contracts/json";
import {
  lockEventRuleAdmission,
  hasWaitingStandaloneReservation,
  tryLockEventRuleAdmission,
  type EventRuleAdmissionOwner,
} from "@scarn/core/pipeline-executions/pipeline-run/infra/event-rule-admission-queries";
import {
  createUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  CoreError,
  CoreValidationError,
  InvariantViolationError,
} from "@scarn/core/lib/errors";
import type { StepDefinitionRepo } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-repo";
import type { StepDefinitionEntity } from "@scarn/core/pipeline-definitions/step-definition/domain/step-definition-entity";
import {
  startTask,
  stepDefinitionTaskSpec,
  stepWritesRepo,
  type StartTaskFromStepDefinitionDeps,
  type TaskEventRule,
} from "@scarn/core/tasks/task/application/start-task-from-step-definition";
import {
  ConcurrencyGroupFullError,
  type TaskGroup,
} from "@scarn/core/tasks/task/application/task-group";
import type { TaskPipelineRunPort } from "@scarn/core/tasks/task/application/task-pipeline-run-port";
import type { TaskEntity } from "@scarn/core/tasks/task/domain/task-entity";
import { ConversationMessageEntity } from "../domain/conversation-message-entity";
import type { ConversationRepo } from "./conversation-repo";
import {
  keyedInputMessageBody,
  newestSessionTaskOfStep,
} from "./keyed-conversation-task";
import type {
  StandaloneConversationTurn,
  StandaloneConversationTurnRepo,
} from "./standalone-conversation-turn-repo";

export type StandaloneConversationTurnsDeps = StartTaskFromStepDefinitionDeps & {
  eventOwnerWakeup?: (
    owner: EventRuleAdmissionOwner,
    tx: DbExecutor,
  ) => Promise<void>;
  conversationRepo: ConversationRepo;
  standaloneConversationTurnRepo: StandaloneConversationTurnRepo;
  stepDefinitionRepo: Pick<StepDefinitionRepo, "load">;
};

export type StandaloneTurnStart =
  | { outcome: "started" | "held"; turnId: UuidV7; task: TaskEntity | null }
  | { outcome: "skipped"; error: ConcurrencyGroupFullError }
  | { outcome: "failed"; error: CoreError };

const membershipsFor = async (
  turn: Pick<
    StandaloneConversationTurn,
    | "projectId"
    | "startedByEventRuleId"
    | "concurrencyMax"
    | "concurrencyWaiting"
    | "admissionScope"
    | "concurrencyGroupKeys"
  >,
  step: StepDefinitionEntity,
  deps: StandaloneConversationTurnsDeps,
  tx: DbExecutor,
) =>
  await deps.taskGroup.groupsOf(
    { projectId: turn.projectId, workItemId: null, pipelineRunId: null },
    {
      step: {
        stepKey: step.key,
        concurrency: step.concurrency,
        namedGroups: step.concurrencyGroups,
      },
      schedule: null,
      eventRule: {
        eventRuleId: turn.startedByEventRuleId,
        concurrency: {
          max: turn.concurrencyMax,
          waiting: turn.concurrencyWaiting,
        },
        scope: turn.admissionScope,
        concurrencyGroupKeys: turn.concurrencyGroupKeys,
      },
    },
    tx,
  );

/** A pending intent is transferred, never duplicated; foreign-lock callers may only try its owner. */
export const startHeldStandaloneConversationTurn = async (
  turnId: UuidV7,
  deps: StandaloneConversationTurnsDeps,
  tx: DbExecutor,
  onlyIfAdmitted = false,
): Promise<TaskEntity | null> => {
  const repo = deps.standaloneConversationTurnRepo;
  const turn = await repo.load(turnId, tx);
  if (!turn || turn.state !== "pending") return null;
  const owner = {
    projectId: turn.projectId,
    eventRuleId: turn.startedByEventRuleId,
    scope: turn.admissionScope,
  };
  if (!(await tryLockEventRuleAdmission(owner, tx))) {
    await deps.eventOwnerWakeup?.(owner, tx);
    return null;
  }
  await deps.conversationRepo.lock(turn.conversationId, tx);
  try {
    return await tx.transaction(
      async (savepoint) =>
        await claimStandaloneTurn(turnId, deps, savepoint, onlyIfAdmitted),
    );
  } catch (error) {
    if (!(error instanceof CoreError)) throw error;
    await repo.releaseReservations(turnId, tx);
    await repo.finish(
      turnId,
      { state: "skipped", reason: error.code },
      deps.timeProvider.now(),
      tx,
    );
    return null;
  }
};

const claimStandaloneTurn = async (
  turnId: UuidV7,
  deps: StandaloneConversationTurnsDeps,
  tx: DbExecutor,
  onlyIfAdmitted: boolean,
): Promise<TaskEntity | null> => {
  const repo = deps.standaloneConversationTurnRepo;
  const turn = await repo.load(turnId, tx);
  if (!turn || turn.state !== "pending") return null;
  const conversation = await deps.conversationRepo.lock(
    turn.conversationId,
    tx,
  );
  if (!conversation) {
    throw new InvariantViolationError(
      "Turn conversation is missing",
      "STANDALONE_TURN_CONVERSATION_MISSING",
    );
  }
  const [live, held] = await Promise.all([
    deps.taskRepo.listLiveByConversationId(conversation.id, tx),
    repo.listHeld(conversation.id, tx),
  ]);
  if (
    live.length > 0 ||
    held[0]?.kind !== "standalone" ||
    held[0].turnId !== turn.id
  ) {
    return null;
  }
  const step = await deps.stepDefinitionRepo.load(turn.stepDefinitionId, tx);
  if (!step || step.projectId !== turn.projectId) {
    throw new InvariantViolationError(
      "Turn step is missing",
      "STANDALONE_TURN_STEP_MISSING",
    );
  }
  if (onlyIfAdmitted) {
    const memberships = await membershipsFor(turn, step, deps, tx);
    const arrival = await deps.taskGroup.arrive(memberships, tx, {
      reservationId: turn.id,
    });
    if (arrival.decision !== "admit") return null;
  }
  const previousTaskId = await newestSessionTaskOfStep(
    conversation.id,
    step,
    deps,
    tx,
  );
  const started = await startTask(
    stepDefinitionTaskSpec(step, await stepWritesRepo(step, deps, tx)),
    {
      projectId: turn.projectId,
      workItemId: null,
      conversationId: conversation.id,
      eventRule: {
        eventRuleId: turn.startedByEventRuleId,
        concurrency: {
          max: turn.concurrencyMax,
          waiting: turn.concurrencyWaiting,
        },
        scope: turn.admissionScope,
        concurrencyGroupKeys: turn.concurrencyGroupKeys,
      },
      inputJson: turn.inputJson,
      executionTimeoutSeconds: null,
      startedByUserId: null,
      startedByAutomationId: turn.startedByAutomationId,
    },
    deps,
    tx,
    { reservationId: turn.id, previousTaskId },
  );
  const now = deps.timeProvider.now();
  await repo.releaseReservations(turn.id, tx);
  if (!started.ok) {
    await repo.finish(
      turn.id,
      { state: "skipped", reason: started.error.code },
      now,
      tx,
    );
    return null;
  }
  await repo.finish(
    turn.id,
    { state: "started", taskId: started.value.task.id },
    now,
    tx,
  );
  await deps.conversationRepo.save(conversation.acceptPersonMessage(now), tx);
  await deps.conversationRepo.insertMessage(
    ConversationMessageEntity.person({
      conversationId: conversation.id,
      authorExternal: {
        provider: "scarn",
        id: turn.startedByAutomationId ?? turn.startedByEventRuleId,
        displayName: "Scarn automation",
      },
      body: keyedInputMessageBody(turn.inputJson),
      createdAt: now,
    }),
    tx,
  );
  return started.value.task;
};

/** Reserve admission before returning held, without creating a competing conversation Task. */
export const enqueueStandaloneConversationTurn = async (
  input: {
    projectId: UuidV7;
    conversationKey: string;
    step: StepDefinitionEntity;
    automationId: UuidV7;
    eventRule: TaskEventRule;
    inputJson: AnyJsonValue | null;
  },
  deps: StandaloneConversationTurnsDeps,
  tx: DbExecutor,
): Promise<StandaloneTurnStart> => {
  await lockEventRuleAdmission(
    {
      projectId: input.projectId,
      eventRuleId: input.eventRule.eventRuleId,
      scope: input.eventRule.scope,
    },
    tx,
  );
  if (input.step.projectId !== input.projectId) {
    return {
      outcome: "failed",
      error: new CoreValidationError(
        "The step belongs to another project",
        "STANDALONE_TURN_STEP_PROJECT_MISMATCH",
      ),
    };
  }
  if (
    !(await deps.standaloneConversationTurnRepo.isLiveOwner(
      {
        projectId: input.projectId,
        automationId: input.automationId,
        eventRuleId: input.eventRule.eventRuleId,
      },
      tx,
    ))
  ) {
    return {
      outcome: "failed",
      error: new CoreValidationError(
        "The event rule owner is unavailable in this project",
        "AUTOMATION_EVENT_RULE_NOT_FOUND",
      ),
    };
  }
  const now = deps.timeProvider.now();
  const conversation = await deps.conversationRepo.findOrCreateByKey(
    input.projectId,
    input.conversationKey,
    now,
    tx,
  );
  const turn = {
    id: createUuidV7(),
    projectId: input.projectId,
    conversationId: conversation.id,
    stepDefinitionId: input.step.id,
    startedByAutomationId: input.automationId,
    startedByEventRuleId: input.eventRule.eventRuleId,
    concurrencyMax: input.eventRule.concurrency.max,
    concurrencyWaiting: input.eventRule.concurrency.waiting,
    admissionScope: input.eventRule.scope,
    concurrencyGroupKeys: [...input.eventRule.concurrencyGroupKeys],
    inputJson: input.inputJson,
    createdAt: now,
  };
  const held = await deps.standaloneConversationTurnRepo.listHeld(
    conversation.id,
    tx,
  );
  const forceWait =
    held.some((each) => each.kind === "pipeline") ||
    (await hasWaitingStandaloneReservation(
      held.flatMap((each) => (each.kind === "standalone" ? [each.turnId] : [])),
      tx,
    ));
  const memberships = await membershipsFor(turn, input.step, deps, tx);
  const arrival = await deps.taskGroup.arrive(memberships, tx, { forceWait });
  if (arrival.decision === "drop") {
    return {
      outcome: "skipped",
      error: new ConcurrencyGroupFullError(
        arrival.group,
        arrival.heldBy,
        arrival.holders,
      ),
    };
  }
  await deps.standaloneConversationTurnRepo.create(turn, tx);
  await deps.standaloneConversationTurnRepo.reserve(
    turn.id,
    memberships,
    arrival.decision === "admit",
    tx,
  );
  const task = await startHeldStandaloneConversationTurn(turn.id, deps, tx);
  if (task === null) {
    const stored = await deps.standaloneConversationTurnRepo.load(turn.id, tx);
    if (stored?.state === "skipped") {
      return {
        outcome: "failed",
        error: new CoreValidationError(
          "The standalone conversation turn could not start",
          stored.reason ?? "STANDALONE_TURN_START_FAILED",
        ),
      };
    }
  }
  return {
    outcome:
      task && task.status !== "waiting_for_concurrency_slot"
        ? "started"
        : "held",
    turnId: turn.id,
    task,
  };
};

/** Pending cancellation is internal; an already-started turn is cancelled through its real Task. */
export const cancelPendingStandaloneConversationTurn = async (
  turnId: UuidV7,
  deps: StandaloneConversationTurnsDeps & {
    taskGroup: StartTaskFromStepDefinitionDeps["taskGroup"] &
      Pick<TaskGroup, "released">;
    taskPipelineRun: Pick<TaskPipelineRunPort, "passConversationTurn">;
  },
  tx: DbExecutor,
): Promise<boolean> => {
  const repo = deps.standaloneConversationTurnRepo;
  const before = await repo.load(turnId, tx);
  if (!before) return false;
  await deps.conversationRepo.lock(before.conversationId, tx);
  const turn = await repo.load(turnId, tx);
  if (!turn || turn.state !== "pending") return false;
  const step = await deps.stepDefinitionRepo.load(turn.stepDefinitionId, tx);
  if (!step) return false;
  const memberships = await membershipsFor(turn, step, deps, tx);
  await repo.releaseReservations(turn.id, tx);
  const cancelled = await repo.finish(
    turn.id,
    { state: "cancelled" },
    deps.timeProvider.now(),
    tx,
  );
  await deps.taskGroup.released(memberships, tx);
  await deps.taskPipelineRun.passConversationTurn(turn.conversationId, tx);
  return cancelled;
};
