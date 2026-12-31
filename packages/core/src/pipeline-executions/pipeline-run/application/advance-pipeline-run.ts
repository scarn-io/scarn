/* eslint-disable max-lines */
import type { JsonObject } from "@scarn/shared-core/pipelines";
import { assertNever } from "@scarn/core/lib/assert-never";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  CoreValidationError,
  InvariantViolationError,
  ResourceNotFoundError,
} from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { ManagedLaunchRepo } from "@scarn/core/connections/managed-mcp-connection/application/managed-launch-repo";
import {
  createUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import type { PipelineGraphVersionRepo } from "@scarn/core/pipeline-definitions/pipeline-graph/application/pipeline-graph-version-repo";
import type { PipelineGraphVersionEntity } from "@scarn/core/pipeline-definitions/pipeline-graph/domain/pipeline-graph-version-entity";
import type { StepDefinitionRepo } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-repo";
import type { StepDefinitionEntity } from "@scarn/core/pipeline-definitions/step-definition/domain/step-definition-entity";
import { buildTaskInstructionsFromStepDefinition } from "@scarn/core/pipeline-definitions/step-definition/domain/build-task-instructions-from-step-definition";
import type { TaskRepo } from "@scarn/core/tasks/task/application/task-repo";
import type { GrantRequestRepo } from "@scarn/core/tasks/grant-request/application/grant-request-repo";
import {
  onRunEnded,
  syncTaskWithRun,
} from "@scarn/core/tasks/task/application/on-run-ended";
import type { TaskPipelineRunPort } from "@scarn/core/tasks/task/application/task-pipeline-run-port";
import { noopTaskOutcomePort } from "@scarn/core/tasks/task/application/task-outcome-port";
import { onTaskEnded } from "@scarn/core/tasks/task/application/on-task-ended";
import {
  ConcurrencyGroupFullError,
  scopedToTask,
  fullConcurrencyGroupRef,
  type FullConcurrencyGroupRef,
  type TaskGroup,
} from "@scarn/core/tasks/task/application/task-group";
import { TaskEntity } from "@scarn/core/tasks/task/domain/task-entity";
import type { TaskRunRepo } from "@scarn/core/tasks/task-run/application/task-run-repo";
import type { TaskRunEntity } from "@scarn/core/tasks/task-run/domain/task-run-entity";
import type {
  TaskRunOutcome,
  TaskRunSnapshotReader,
} from "@scarn/core/tasks/task-run/application/task-run-snapshot-reader";
import type { WorkNotifier } from "@scarn/core/tasks/task-run/application/work-notifier";
import type { EndedTaskSessions } from "@scarn/core/tasks/task-run/application/delete-task-sessions";
import { followUpRunBase } from "@scarn/core/tasks/task/application/follow-up";
import type { AutomationRepo } from "@scarn/core/pipeline-definitions/automation/application/automation-repo";
import type { WorkItemRepo } from "@scarn/core/work-items/work-item/application/work-item-repo";
import type { WorkItemEntity } from "@scarn/core/work-items/work-item/domain/work-item-entity";
import {
  notifyWaitingForPerson,
  type NotifyWaitingForPersonDeps,
  type WaitingSubject,
} from "@scarn/core/notifications/user-notification/application/notify-waiting-for-person";
import type { ConversationRepo } from "@scarn/core/conversations/conversation/application/conversation-repo";
import type { StandaloneConversationTurnRepo } from "@scarn/core/conversations/conversation/application/standalone-conversation-turn-repo";
import { startHeldStandaloneConversationTurn } from "@scarn/core/conversations/conversation/application/standalone-conversation-turns";
import {
  keyedInputMessageBody,
  newestSessionTaskOfStep,
} from "@scarn/core/conversations/conversation/application/keyed-conversation-task";
import type { ConversationEntity } from "@scarn/core/conversations/conversation/domain/conversation-entity";
import {
  ConversationMessageEntity,
  type PersonAuthor,
} from "@scarn/core/conversations/conversation/domain/conversation-message-entity";
import { parseWorkItemId } from "@scarn/core/work-items/work-item/contracts/work-item-id";
import { loadWorkItemWaitingOnUserIds } from "@scarn/core/work-items/work-item/application/load-work-item-waiting-on";
import { WorkItemCommentEntity } from "@scarn/core/work-items/work-item-comment/domain/work-item-comment-entity";
import { parseWorkItemCommentId } from "@scarn/core/work-items/work-item-comment/contracts/work-item-comment-id";
import { taskMaxTurns } from "@scarn/core/tasks/task/domain/task-turns";
import { withRepoWrite } from "@scarn/core/tasks/task/domain/grants";
import { stepWritesRepo } from "@scarn/core/tasks/task/application/start-task-from-step-definition";
import type { TaskExecutionConfigRepo } from "@scarn/core/tasks/task-execution-config/application/task-execution-config-repo";
import type { WorkItemCommentRepo } from "@scarn/core/work-items/work-item-comment/application/work-item-comment-repo";
import type { WorkItemBlockRepo } from "@scarn/core/work-items/work-item-block/application/work-item-block-repo";
import { decide } from "../domain/engine/decide";
import { queuedTaskForHeldVisit } from "../domain/engine/held-visit";
import {
  DecideError,
  ENGINE_ERRORS,
  type Command,
  type EngineEvent,
  type Ignored,
  type QueuedTask,
  type RunState,
  type TaskInfo,
  type VisitStatus,
} from "../domain/engine/types";
import { type EngineError } from "../contracts/pipeline-run-routing";
import type { PipelineRunEntity } from "../domain/pipeline-run-entity";
import {
  NodeVisitEntity,
  type StepVisitEntity,
} from "../domain/node-visit-entity";
import {
  detectRunCompletion,
  type RunCompletion,
} from "../domain/run-completion";
import type { NodeVisitQuestionRepo } from "./node-visit-question-repo";
import { nodeTaskExecutionConfigId } from "./node-task-execution-config";
import type {
  HeldVisitRef,
  PipelineRunHistory,
  PipelineRunRepo,
} from "./pipeline-run-repo";
import type { PipelineRunEndedPort } from "./pipeline-run-ended-port";

export type AdvancePipelineRunDeps = {
  eventOwnerWakeup?: (
    owner: { projectId: UuidV7; eventRuleId: UuidV7; scope: string },
    tx: DbExecutor,
    dedupeKey?: string,
  ) => Promise<void>;
  standaloneConversationTurnRepo?: StandaloneConversationTurnRepo;
  workItemCommentRepo: WorkItemCommentRepo;
  nodeVisitQuestionRepo: NodeVisitQuestionRepo;
  pipelineRunRepo: PipelineRunRepo;
  pipelineGraphVersionRepo: PipelineGraphVersionRepo;
  stepDefinitionRepo: StepDefinitionRepo;
  taskExecutionConfigRepo: Pick<
    TaskExecutionConfigRepo,
    "load" | "findOrCreate"
  >;
  taskRepo: TaskRepo;
  grantRequestRepo: GrantRequestRepo;
  taskRunRepo: TaskRunRepo;
  taskRunSnapshotReader: Pick<TaskRunSnapshotReader, "loadOutcomes">;
  conversationRepo: ConversationRepo;
  workItemRepo: WorkItemRepo;
  workItemBlockRepo: WorkItemBlockRepo;
  automationRepo: Pick<AutomationRepo, "loadMany">;
  taskGroup: Pick<TaskGroup, "arrive" | "ended" | "groupsOf">;
  notifications: NotifyWaitingForPersonDeps;
  timeProvider: TimeProvider;
  workNotifier: WorkNotifier;
  managedLaunchRepo: Pick<
    ManagedLaunchRepo,
    "closeAllForRun" | "listOperations"
  >;
  /** Told, in the transaction, of every run an advance ends. */
  pipelineRunEnded: PipelineRunEndedPort;
};

export type AdvanceOutcome = {
  run: PipelineRunEntity;
  /** Set when this advance moved the run from open to terminal. */
  completion: RunCompletion | null;
  /**
   * Every run this advance ended, each once: this run, and runs it ended in
   * turn (a promoted run, a conversation turn's hand-off). Report each after
   * the outermost transaction commits.
   */
  completions: RunCompletion[];
  /** Why `decide` did nothing, e.g. a late result for a superseded visit. */
  ignored: Ignored | null;
  /**
   * The messages this advance wrote to the conversations of the Tasks it
   * queued: a steer's, and a keyed step's input.
   */
  messages: ConversationMessageEntity[];
  queuedTaskIds: UuidV7[];
  /** Saved agent sessions of the Tasks this advance ended; delete after commit. */
  endedSessionObjectKeys: string[];
};

export type AdvanceError = ResourceNotFoundError | CoreValidationError;

/**
 * Where a steer's Task goes (decision 19): into `conversationId`, following
 * `previousTaskId` (whose session its first run restores), with the steer
 * message stored there as `kind: steer`.
 */
export type SteerContext = {
  conversationId: UuidV7;
  previousTaskId: UuidV7;
  quoteText: string | null;
};

export type AdvanceOptions = {
  /**
   * Checks the locked run before `decide`; an error stops the advance
   * before anything is written. Not passed on to follow-up advances.
   */
  check?(loaded: LoadedRun): Promise<AdvanceError | null>;
  /**
   * For a `rerun_from` with a message: runs after `check`, before `decide`,
   * and says where the rerun's Task and its message go. Not passed on to
   * follow-up advances.
   */
  steer?(loaded: LoadedRun): Promise<SteerContext | null>;
};

/** What an advance read about the run under its lock. */
export type LoadedRun = {
  run: PipelineRunEntity;
  version: PipelineGraphVersionEntity;
  history: PipelineRunHistory;
  /** Collects the sessions of Tasks a hook ends; deleted after commit. */
  endedTaskSessions: EndedTaskSessions;
  tx: DbExecutor;
};

const ENDED_VISIT_STATUSES: ReadonlySet<VisitStatus> = new Set([
  "succeeded",
  "failed",
  "cancelled",
  "superseded",
]);

const toTaskInfo = (task: TaskRunOutcome): TaskInfo => ({
  id: task.id,
  status: task.status,
  result: task.resultJson,
  error: task.errorJson,
  workBranch: task.workBranch,
});

export const decideErrorToResult = (
  error: DecideError,
  event: EngineEvent,
): AdvanceError => {
  if (error.code === "unknown_visit") {
    return new ResourceNotFoundError(
      "Node visit",
      "visitId" in event ? event.visitId : "unknown",
    );
  }
  return new CoreValidationError(
    error.message,
    `PIPELINE_RUN_${error.code.toUpperCase()}`,
    error.meta,
  );
};

/**
 * Applies `decide`'s commands, in order, to the tables. Keeps the visits and
 * Tasks it has touched in memory so later commands patch the latest state.
 */
class CommandWriter {
  private readonly visits: Map<string, NodeVisitEntity>;
  private readonly stepDefinitions = new Map<UuidV7, StepDefinitionEntity>();
  private readonly visitTaskEntities = new Map<UuidV7, TaskEntity>();
  private readonly tasks = new Map<string, TaskRunEntity>();
  private readonly openedDecisionVisitIds: UuidV7[] = [];
  public run: PipelineRunEntity;
  public readonly messages: ConversationMessageEntity[] = [];
  public readonly queuedTaskIds: UuidV7[] = [];
  public readonly endedSessionObjectKeys = new Set<string>();
  /**
   * Keyed conversations whose Task these commands ended. Their turns pass
   * once every command is written, so a held visit of this run is read as
   * the commands left it.
   */
  public readonly conversationTurns = new Set<UuidV7>();
  /** Visits whose Task was dropped by a full concurrency group. */
  public readonly droppedVisits: {
    visitId: string;
    group: FullConcurrencyGroupRef;
    error: EngineError;
  }[] = [];

  constructor(
    run: PipelineRunEntity,
    private readonly history: PipelineRunHistory,
    private readonly version: PipelineGraphVersionEntity,
    private readonly workItem: WorkItemEntity | null,
    private readonly now: Date,
    private readonly deps: AdvancePipelineRunDeps,
    private readonly tx: DbExecutor,
    private readonly steer: SteerContext | null,
  ) {
    this.run = run;
    this.visits = new Map(history.visits.map((visit) => [visit.id, visit]));
  }

  private isDecisionWait(visit: NodeVisitEntity): boolean {
    const node = this.version.definitionJson.nodes[visit.nodeId];
    return (
      visit.nodeKind === "wait" &&
      visit.status === "waiting" &&
      node?.kind === "wait" &&
      node.for === "decision"
    );
  }

  /**
   * Visits only end through `updateVisit`. A step visit that ends while its
   * Task waits (for a person or for work) cancels the Task, which ends it
   * (`onTaskEnded`); a Task with a run still open is cancelled by `cancelTask`.
   */
  private async onStepVisitEnded(visit: NodeVisitEntity): Promise<void> {
    if (
      visit.nodeKind !== "step" ||
      !ENDED_VISIT_STATUSES.has(visit.status) ||
      !visit.taskId
    ) {
      return;
    }
    const task = await this.loadVisitTask(visit.taskId);
    const cancelled = task.cancelWaiting(this.now);
    if (cancelled === task) {
      return;
    }
    const ended = await onTaskEnded(
      await this.deps.taskRepo.save(cancelled, this.tx),
      null,
      {
        ...this.deps,
        endedTaskSessions: this.endedSessionObjectKeys,
        taskPipelineRun: this.turnCollector,
      },
      this.tx,
    );
    this.visitTaskEntities.set(ended.id, ended);
  }

  private readonly turnCollector: Pick<
    TaskPipelineRunPort,
    "passConversationTurn"
  > = {
    passConversationTurn: (conversationId) => {
      this.conversationTurns.add(conversationId);
      return Promise.resolve();
    },
  };

  async apply(command: Command): Promise<void> {
    const { pipelineRunRepo } = this.deps;
    switch (command.type) {
      case "startAttempt":
        await this.startAttempt(command);
        return;
      case "createVisit": {
        const visit = NodeVisitEntity.fromEngineVisit(
          this.run.id,
          command.visit,
        );
        await pipelineRunRepo.insertVisit(visit, this.tx);
        this.visits.set(visit.id, visit);
        if (this.isDecisionWait(visit)) {
          this.openedDecisionVisitIds.push(visit.id);
        }
        return;
      }
      case "updateVisit": {
        const current = this.visits.get(command.visitId);
        if (!current) {
          throw new InvariantViolationError(
            `decide updated visit ${command.visitId}, which isn't in run ${this.run.id}`,
            "PIPELINE_RUN_VISIT_MISSING",
          );
        }
        const updated = current.withPatch(command.patch);
        await pipelineRunRepo.updateVisit(updated, this.tx);
        this.visits.set(updated.id, updated);
        if (command.patch.status !== undefined) {
          await this.onStepVisitEnded(updated);
        }
        return;
      }
      case "createLaneGroup":
        await pipelineRunRepo.insertLaneGroup(
          this.run.id,
          command.group,
          command.lanes,
          this.tx,
        );
        return;
      case "updateLaneGroup":
        await pipelineRunRepo.updateLaneGroup(
          parseUuidV7(command.groupId),
          command.patch,
          this.tx,
        );
        return;
      case "createLane":
        await pipelineRunRepo.insertLane(command.lane, this.tx);
        return;
      case "updateLane":
        await pipelineRunRepo.updateLane(
          parseUuidV7(command.laneId),
          command.patch,
          this.tx,
        );
        return;
      case "queueTask":
        await this.queueTask(command.task);
        return;
      case "cancelTask":
        await this.cancelTask(command.taskId);
        return;
      case "updateRun":
        this.run = this.run.withPatch(command.patch, this.now);
        return;
      case "askQuestion":
        await this.askQuestion(command);
        return;
      case "updateQuestion":
        await this.deps.nodeVisitQuestionRepo.update(
          parseUuidV7(command.questionId),
          command.patch,
          this.tx,
        );
        return;
      default:
        return assertNever(command);
    }
  }

  /**
   * Records how the latest attempt ended, then adds the one that starts. In
   * that order: attempt 1 has no row until its snapshot is written.
   */
  private async startAttempt({
    attempt,
    previous,
  }: Extract<Command, { type: "startAttempt" }>): Promise<void> {
    const { pipelineRunRepo } = this.deps;
    const latest = this.history.attempts.at(-1);
    if (!latest) {
      throw new InvariantViolationError(
        `Run ${this.run.id} has no attempt to follow`,
        "PIPELINE_RUN_ATTEMPT_MISSING",
      );
    }
    await pipelineRunRepo.writeAttemptSnapshot(
      this.run.id,
      latest,
      previous,
      this.tx,
    );
    await pipelineRunRepo.insertAttempt(this.run.id, attempt, this.tx);
    this.run = this.run.withPatch({ attemptNumber: attempt.number }, this.now);
  }

  private async askQuestion(
    command: Extract<Command, { type: "askQuestion" }>,
  ): Promise<void> {
    const workItemId = this.run.workItemId;
    if (workItemId !== null) {
      await this.deps.workItemCommentRepo.create(
        WorkItemCommentEntity.createAgentQuestion({
          id: parseWorkItemCommentId(command.commentId),
          projectId: this.run.projectId,
          workItemId,
          body: command.body,
          createdAt: this.now,
        }),
        this.tx,
      );
    }
    await this.deps.nodeVisitQuestionRepo.create(
      this.run.id,
      {
        id: command.questionId,
        visitId: command.visitId,
        commentId: workItemId === null ? null : command.commentId,
        body: command.body,
        answerBody: null,
        status: "open",
        answerCommentId: null,
        answeredByUserId: null,
        createdAt: this.now.toISOString(),
        resolvedAt: null,
      },
      this.tx,
    );
    await this.notifyWaiting(
      { questionId: parseUuidV7(command.questionId), source: "system" },
      null,
      command.body,
    );
  }

  /**
   * Notifies once for each decision wait visit this advance opened that is
   * still waiting after every command, so one that failed on entry (bad
   * args, too many runs) notifies nobody.
   */
  async notifyDecisionWaits(): Promise<void> {
    for (const visitId of this.openedDecisionVisitIds) {
      const visit = this.visits.get(visitId);
      if (visit?.status !== "waiting") {
        continue;
      }
      const node = this.version.definitionJson.nodes[visit.nodeId];
      const title = node?.kind === "wait" ? node.title : undefined;
      await this.notifyWaiting(
        { visitId: visit.id, source: "system" },
        null,
        title ? `Decision needed: ${title}` : "A decision is needed",
      );
    }
  }

  /**
   * Tells the work item's assignee, its creator, the run's starter and, for
   * a run an automation started, whoever last enabled the automation that
   * Scarn waits on them.
   */
  private async notifyWaiting(
    subject: WaitingSubject,
    taskId: UuidV7 | null,
    body: string,
  ): Promise<void> {
    const [workItemPeople, automationEnabler] = await Promise.all([
      loadWorkItemWaitingOnUserIds(
        this.workItem,
        this.run.triggeredByUserId,
        this.deps.workItemRepo,
        this.tx,
      ),
      this.loadAutomationEnabler(),
    ]);
    await notifyWaitingForPerson(
      {
        projectId: this.run.projectId,
        workItemId: this.run.workItemId,
        workItemTitle: this.workItem?.title ?? null,
        pipelineExecutionId: this.run.id,
        taskId,
        body,
        subject,
        recipientUserIds:
          automationEnabler === null
            ? workItemPeople
            : [...workItemPeople, automationEnabler],
        now: this.now,
      },
      this.deps.notifications,
      this.tx,
    );
  }

  private async loadAutomationEnabler(): Promise<UuidV7 | null> {
    if (this.run.startedByAutomationId === null) {
      return null;
    }
    const [automation] = await this.deps.automationRepo.loadMany(
      [this.run.startedByAutomationId],
      this.tx,
    );
    return automation?.enabledByUserId ?? null;
  }

  private async stepDefinitionFor(
    stepKey: string,
  ): Promise<StepDefinitionEntity> {
    const id = this.version.stepDefinitionIdFor(stepKey);
    if (!id) {
      throw new InvariantViolationError(
        `Pipeline version ${this.version.id} has no pinned step for "${stepKey}"`,
        "PIPELINE_VERSION_STEP_NOT_PINNED",
      );
    }
    const cached = this.stepDefinitions.get(id);
    if (cached) {
      return cached;
    }
    const loaded = await this.deps.stepDefinitionRepo.load(id, this.tx);
    if (!loaded) {
      throw new InvariantViolationError(
        `Pinned step definition ${id} is missing`,
        "PIPELINE_VERSION_STEP_MISSING",
      );
    }
    this.stepDefinitions.set(id, loaded);
    return loaded;
  }

  private async loadTask(taskId: string): Promise<TaskRunEntity | null> {
    const cached = this.tasks.get(taskId);
    if (cached) {
      return cached;
    }
    const loaded = await this.deps.taskRunRepo.load(
      parseUuidV7(taskId),
      this.tx,
    );
    if (loaded) {
      this.tasks.set(loaded.id, loaded);
    }
    return loaded;
  }

  private async loadVisitTask(taskId: UuidV7): Promise<TaskEntity> {
    const cached = this.visitTaskEntities.get(taskId);
    if (cached) {
      return cached;
    }
    const loaded = await this.deps.taskRepo.load(taskId, this.tx);
    if (!loaded) {
      throw new InvariantViolationError(
        `Task ${taskId} of run ${this.run.id} is missing`,
        "PIPELINE_RUN_TASK_MISSING",
      );
    }
    this.visitTaskEntities.set(loaded.id, loaded);
    return loaded;
  }

  /**
   * The visit's Task, created by its first run: the step's instructions, the
   * run's input, and the node's `retry`/`maxTurns`. A new Task first arrives
   * at its step's concurrency group: with no place but room to wait it is
   * created `waiting_for_concurrency_slot`; a full group creates nothing and
   * returns null, recording the drop for `advancePipelineRun` to report.
   */
  private async taskForVisit(
    queued: QueuedTask,
    previousRun: TaskRunEntity | null,
  ): Promise<TaskEntity | null> {
    const visit = this.visits.get(queued.visitId);
    if (visit?.nodeKind !== "step") {
      throw new InvariantViolationError(
        `decide queued a run on visit ${queued.visitId}, which isn't a step visit of run ${this.run.id}`,
        "PIPELINE_RUN_VISIT_MISSING",
      );
    }
    if (visit.taskId) {
      return await this.loadVisitTask(visit.taskId);
    }
    const stepDefinition = await this.stepDefinitionFor(queued.stepKey);
    const keyed =
      this.steer === null &&
      (visit.conversationId !== null || queued.conversationKey !== null)
        ? await this.claimConversationTurn(visit, queued.conversationKey)
        : null;
    if (keyed === "held") {
      return null;
    }
    const memberships = await this.deps.taskGroup.groupsOf(
      {
        projectId: this.run.projectId,
        workItemId: this.run.workItemId,
        pipelineRunId: this.run.id,
      },
      {
        step: {
          stepKey: stepDefinition.key,
          concurrency: stepDefinition.concurrency,
          namedGroups: stepDefinition.concurrencyGroups,
        },
        schedule: null,
      },
      this.tx,
    );
    const arrival = await this.deps.taskGroup.arrive(memberships, this.tx);
    if (arrival.decision === "drop") {
      const error = new ConcurrencyGroupFullError(
        scopedToTask(arrival.group, { pipelineRunId: this.run.id }),
        arrival.heldBy,
      );
      const group = fullConcurrencyGroupRef(arrival.group);
      this.droppedVisits.push({
        visitId: visit.id,
        group,
        error: {
          name: ENGINE_ERRORS.concurrencyGroupFull,
          message: error.message,
          cause: { group, heldBy: [...arrival.heldBy] },
        },
      });
      return null;
    }
    const instructions =
      buildTaskInstructionsFromStepDefinition(stepDefinition);
    const node = this.version.definitionJson.nodes[visit.nodeId];
    const task = await this.deps.taskRepo.create(
      TaskEntity.create({
        id: parseUuidV7(queued.taskId),
        projectId: this.run.projectId,
        workItemId: this.run.workItemId,
        pipelineRunId: this.run.id,
        stepDefinitionId: stepDefinition.id,
        stepGrantRequests: stepDefinition.grantRequests,
        ...instructions,
        taskExecutionConfigId: await nodeTaskExecutionConfigId(
          {
            projectId: this.run.projectId,
            stepDefinition,
            environment: node?.kind === "step" ? node.environment : undefined,
          },
          this.deps,
          this.tx,
        ),
        inputJson: queued.input,
        retryJson: node?.kind === "step" ? (node.retry ?? null) : null,
        grants: withRepoWrite(
          stepDefinition.grants,
          await stepWritesRepo(stepDefinition, this.deps, this.tx),
        ),
        maxTurns: taskMaxTurns(
          stepDefinition.maxTurns,
          node?.kind === "step" ? node.maxTurns : undefined,
        ),
        heartbeatSeconds: queued.heartbeatSeconds,
        executionTimeoutSeconds: queued.executionTimeoutSeconds,
        status:
          arrival.decision === "wait"
            ? "waiting_for_concurrency_slot"
            : "queued",
        startedByUserId: this.run.triggeredByUserId,
        startedByAutomationId: this.run.startedByAutomationId,
        previousTaskId: this.steer
          ? this.steer.previousTaskId
          : keyed
            ? await newestSessionTaskOfStep(
                keyed.id,
                stepDefinition,
                this.deps,
                this.tx,
              )
            : previousRun?.kind === instructions.kind
              ? previousRun.taskId
              : null,
        conversationId: this.steer?.conversationId ?? keyed?.id ?? null,
        createdAt: this.now,
      }),
      this.tx,
    );
    await this.deps.taskRepo.addMemberships(task, memberships, this.tx);
    this.visitTaskEntities.set(task.id, task);
    await this.deps.pipelineRunRepo.setVisitTask(visit.id, task.id, this.tx);
    this.visits.set(visit.id, visit.withTaskId(task.id));
    if (keyed) {
      await this.writeKeyedInputMessage(keyed, queued.input);
    }
    return task;
  }

  /**
   * Locks a keyed visit's conversation, finding or creating it by `key` on
   * entry (decision 6) and recording it on the visit. The visit takes the
   * turn when no Task of the conversation is live (with the floor or
   * waiting) and no older visit is held for it; otherwise it is held
   * (decision 8): it stays `active` with no Task until the conversation's
   * turn passes to it.
   */
  private async claimConversationTurn(
    visit: StepVisitEntity,
    key: string | null,
  ): Promise<ConversationEntity | "held"> {
    const conversation = visit.conversationId
      ? await this.deps.conversationRepo.lock(visit.conversationId, this.tx)
      : key === null
        ? null
        : await this.deps.conversationRepo.findOrCreateByKey(
            this.run.projectId,
            key,
            this.now,
            this.tx,
          );
    if (!conversation) {
      throw new InvariantViolationError(
        `Conversation ${visit.conversationId ?? "(none)"} of visit ${visit.id} is missing`,
        "PIPELINE_RUN_VISIT_CONVERSATION_MISSING",
      );
    }
    if (visit.conversationId !== conversation.id) {
      await this.deps.pipelineRunRepo.setVisitConversation(
        visit.id,
        conversation.id,
        this.tx,
      );
      this.visits.set(visit.id, visit.withConversationId(conversation.id));
    }
    const [live, held] = await Promise.all([
      this.deps.taskRepo.listLiveByConversationId(conversation.id, this.tx),
      this.deps.standaloneConversationTurnRepo
        ? this.deps.standaloneConversationTurnRepo.listHeld(
            conversation.id,
            this.tx,
          )
        : this.deps.pipelineRunRepo.listHeldVisits(conversation.id, this.tx),
    ]);
    const place = held.findIndex(
      (each) => "visitId" in each && each.visitId === visit.id,
    );
    const olderHeld = place === -1 ? held.length > 0 : place > 0;
    return live.length > 0 || olderHeld ? "held" : conversation;
  }

  /**
   * The keyed step's input as the conversation's person message, written
   * when its Task is created so the transcript stays in turn order. Authored
   * by the run's starter; a run no person started (an automation) writes it
   * as Scarn, an external author.
   */
  private async writeKeyedInputMessage(
    conversation: ConversationEntity,
    input: JsonObject,
  ): Promise<void> {
    const author: PersonAuthor = this.run.triggeredByUserId
      ? { authorUserId: this.run.triggeredByUserId }
      : {
          authorExternal: {
            provider: "scarn",
            id: this.run.startedByAutomationId ?? this.run.id,
            displayName: "Scarn automation",
          },
        };
    await this.deps.conversationRepo.save(
      conversation.acceptPersonMessage(this.now),
      this.tx,
    );
    this.messages.push(
      await this.deps.conversationRepo.insertMessage(
        ConversationMessageEntity.person({
          conversationId: conversation.id,
          ...author,
          body: keyedInputMessageBody(input),
          createdAt: this.now,
        }),
        this.tx,
      ),
    );
  }

  private async queueTask(queued: QueuedTask): Promise<void> {
    const previousTask = queued.previousTaskId
      ? await this.loadTask(queued.previousTaskId)
      : null;
    const visitTask = await this.taskForVisit(queued, previousTask);
    if (!visitTask) {
      return;
    }
    const steering = queued.message !== null ? this.steer : null;
    if (visitTask.status !== "waiting_for_concurrency_slot") {
      const task = await this.deps.taskRunRepo.create(
        visitTask.startRun({
          id: parseUuidV7(queued.id),
          status: "queued",
          baseBranch: queued.baseBranch,
          ...(steering
            ? await followUpRunBase(steering.previousTaskId, this.deps, this.tx)
            : {}),
          now: this.now,
        }),
        this.tx,
      );
      this.deps.workNotifier.enqueued(task.projectId);
      this.tasks.set(task.id, task);
      this.queuedTaskIds.push(task.id);
      const { after } = await syncTaskWithRun(task, this.deps, this.tx);
      this.visitTaskEntities.set(after.id, after);
    }

    if (steering && queued.message !== null) {
      await this.writeSteerMessage(steering, queued.visitId, queued.message);
    }
  }

  /**
   * The steer's message, undelivered in the steer Task's conversation
   * (`queued`), so the Task's first run takes it with any other message
   * still pending there.
   */
  private async writeSteerMessage(
    steering: SteerContext,
    visitId: string,
    body: string,
  ): Promise<void> {
    const author = this.visits.get(visitId)?.createdByUserId;
    if (!author) {
      throw new InvariantViolationError(
        "A step message needs the user who sent it",
        "PIPELINE_RUN_MESSAGE_AUTHOR_MISSING",
      );
    }
    const conversation = await this.deps.conversationRepo.lock(
      steering.conversationId,
      this.tx,
    );
    if (!conversation) {
      throw new InvariantViolationError(
        `Conversation ${steering.conversationId} of a steer is missing`,
        "PIPELINE_RUN_STEER_CONVERSATION_MISSING",
      );
    }
    await this.deps.conversationRepo.save(
      conversation.acceptPersonMessage(this.now),
      this.tx,
    );
    this.messages.push(
      await this.deps.conversationRepo.insertMessage(
        ConversationMessageEntity.steer({
          conversationId: conversation.id,
          authorUserId: parseUuidV7(author),
          body,
          quoteText: steering.quoteText,
          createdAt: this.now,
        }),
        this.tx,
      ),
    );
  }

  private async cancelTask(taskId: string): Promise<void> {
    const task = await this.loadTask(taskId);
    if (!task || task.hasOutcome()) {
      return;
    }
    const cancelled = await this.deps.taskRunRepo.save(
      task.withStatus("cancelled", this.now, {
        completedAt: this.now,
        clearClaim: true,
      }),
      this.tx,
    );
    this.tasks.set(cancelled.id, cancelled);
    await onRunEnded(
      cancelled,
      {
        ...this.deps,
        taskOutcomePort: noopTaskOutcomePort,
        endedTaskSessions: this.endedSessionObjectKeys,
        taskPipelineRun: this.turnCollector,
      },
      this.tx,
    );
  }
}

/** Everything `decide` reads about `run`, and the rows it came from. */
export const loadRunState = async (
  run: PipelineRunEntity,
  deps: Pick<
    AdvancePipelineRunDeps,
    | "pipelineRunRepo"
    | "workItemRepo"
    | "nodeVisitQuestionRepo"
    | "taskRunSnapshotReader"
  >,
  tx: DbExecutor,
): Promise<{
  state: RunState;
  history: PipelineRunHistory;
  workItem: WorkItemEntity | null;
}> => {
  const [history, workItem, questions] = await Promise.all([
    deps.pipelineRunRepo.loadHistory(run.id, tx),
    run.workItemId === null
      ? null
      : deps.workItemRepo.load(parseWorkItemId(run.workItemId), tx),
    deps.nodeVisitQuestionRepo.loadByRunId(run.id, tx),
  ]);
  const outcomes = await deps.taskRunSnapshotReader.loadOutcomes(
    history.visitTasks.map((link) => parseUuidV7(link.taskId)),
    tx,
  );
  return {
    history,
    workItem,
    state: {
      run: run.toRunInfo(),
      input: run.inputJson,
      visits: history.visits.map((visit) => visit.toEngineVisit()),
      laneGroups: history.laneGroups,
      lanes: history.lanes,
      visitTasks: history.visitTasks,
      tasks: outcomes.map(toTaskInfo),
      questions,
    },
  };
};

/**
 * Creates the Task of a held visit (a keyed step visit waiting for its
 * conversation's turn, decision 8) once the turn may pass to it, in `tx`:
 * locks the run, then the conversation, and queues the Task as entering the
 * step would have, with the step's input as the conversation's person
 * message. The visit stays held while a Task of the conversation is live or
 * an older visit is held for it. Null when the visit is no longer held (it
 * ended, or already has a Task) or its run is gone.
 */
export const createTaskForHeldVisit = async (
  ref: HeldVisitRef,
  deps: AdvancePipelineRunDeps,
  tx: DbExecutor,
): Promise<AdvanceOutcome | null> => {
  const before = await deps.pipelineRunRepo.lock(ref.pipelineRunId, tx);
  if (!before?.isOpen) {
    return null;
  }
  const version = await deps.pipelineGraphVersionRepo.load(
    before.pipelineGraphVersionId,
    tx,
  );
  if (!version) {
    return null;
  }
  const { state, history, workItem } = await loadRunState(before, deps, tx);
  const visit = history.visits.find((each) => each.id === ref.visitId);
  if (visit?.nodeKind !== "step" || !visit.isHeld) {
    return null;
  }
  const now = deps.timeProvider.now();
  const task = queuedTaskForHeldVisit(version.definitionJson, state, visit.id, {
    newId: createUuidV7,
    now: now.toISOString(),
  });
  const writer = new CommandWriter(
    before,
    history,
    version,
    workItem,
    now,
    deps,
    tx,
    null,
  );
  await writer.apply({ type: "queueTask", task });
  const outcome: AdvanceOutcome = {
    run: before,
    completion: null,
    completions: [],
    ignored: null,
    messages: [...writer.messages],
    queuedTaskIds: [...writer.queuedTaskIds],
    endedSessionObjectKeys: [...writer.endedSessionObjectKeys],
  };
  for (const dropped of writer.droppedVisits) {
    const advanced = Result.unwrap(
      await advancePipelineRun(
        ref.pipelineRunId,
        { type: "task_dropped", ...dropped },
        deps,
        tx,
      ),
    );
    outcome.run = advanced.run;
    outcome.completion = advanced.completion;
    outcome.completions.push(...advanced.completions);
    outcome.messages.push(...advanced.messages);
    outcome.queuedTaskIds.push(...advanced.queuedTaskIds);
    outcome.endedSessionObjectKeys.push(...advanced.endedSessionObjectKeys);
  }
  return outcome;
};

/**
 * Gives a keyed conversation's turn to its oldest held visit (decision 8 of
 * `docs/plans/slack-mention-pipelines.md`), in `tx`, once no Task of the
 * conversation is live. A held visit that queues no Task (its run closed,
 * or its concurrency group was full) passes the turn to the next. Returns
 * the runs the hand-off ended (a held visit's Task dropped by a full group).
 */
export const passConversationTurn = async (
  conversationId: UuidV7,
  deps: AdvancePipelineRunDeps,
  tx: DbExecutor,
  endedTaskSessions?: EndedTaskSessions,
): Promise<RunCompletion[]> => {
  const completions: RunCompletion[] = [];
  await deps.conversationRepo.lock(conversationId, tx);
  const repo = deps.standaloneConversationTurnRepo;
  const held = repo
    ? await repo.listHeld(conversationId, tx)
    : await deps.pipelineRunRepo.listHeldVisits(conversationId, tx);
  for (const visit of held) {
    const live = await deps.taskRepo.listLiveByConversationId(
      conversationId,
      tx,
    );
    if (live.length > 0) {
      break;
    }
    if ("kind" in visit && visit.kind === "standalone") {
      if (repo) {
        const turn = await repo.load(visit.turnId, tx);
        if (turn && deps.eventOwnerWakeup) {
          await deps.eventOwnerWakeup(
            {
              projectId: turn.projectId,
              eventRuleId: turn.startedByEventRuleId,
              scope: turn.admissionScope,
            },
            tx,
          );
          break;
        }
        await startHeldStandaloneConversationTurn(
          visit.turnId,
          {
            ...deps,
            standaloneConversationTurnRepo: repo,
          },
          tx,
        );
      }
      continue;
    }
    const run = await deps.pipelineRunRepo.load(visit.pipelineRunId, tx);
    if (run?.startedByEventRuleId && deps.eventOwnerWakeup) {
      await deps.eventOwnerWakeup(
        {
          projectId: run.projectId,
          eventRuleId: run.startedByEventRuleId,
          scope: run.admissionScope,
        },
        tx,
      );
      break;
    }
    const outcome = await createTaskForHeldVisit(visit, deps, tx);
    for (const key of outcome?.endedSessionObjectKeys ?? []) {
      endedTaskSessions?.add(key);
    }
    completions.push(...(outcome?.completions ?? []));
  }
  return completions;
};

/**
 * Every change to a run goes through here. In one transaction it locks the
 * run row (`SELECT … FOR UPDATE`), loads the whole run, asks the pure
 * `decide` what to do about `event`, and writes the commands it returns in
 * order. A run it ends is told to `deps.pipelineRunEnded` in the same
 * transaction; report `completions` once the outermost transaction commits.
 */
export const advancePipelineRun = async (
  pipelineRunId: UuidV7,
  event: EngineEvent,
  deps: AdvancePipelineRunDeps,
  dbExecutor?: DbExecutor,
  options: AdvanceOptions = {},
): Promise<Result<AdvanceOutcome, AdvanceError>> => {
  const db = dbExecutor ?? getDb();
  return await db.transaction(async (tx) => {
    const before = await deps.pipelineRunRepo.lock(pipelineRunId, tx);
    if (!before) {
      return Result.err(
        new ResourceNotFoundError("Pipeline run", pipelineRunId),
      );
    }
    const version = await deps.pipelineGraphVersionRepo.load(
      before.pipelineGraphVersionId,
      tx,
    );
    if (!version) {
      return Result.err(
        new ResourceNotFoundError(
          "Pipeline graph version",
          before.pipelineGraphVersionId,
        ),
      );
    }

    const loaded = await loadRunState(before, deps, tx);
    const { history, workItem } = loaded;
    const hookSessions: EndedTaskSessions = new Set();
    const hookInput: LoadedRun = {
      run: before,
      version,
      history,
      endedTaskSessions: hookSessions,
      tx,
    };
    const rejected = await options.check?.(hookInput);
    if (rejected) {
      return Result.err(rejected);
    }
    const steer = (await options.steer?.(hookInput)) ?? null;
    const state =
      hookSessions.size === 0 && steer === null
        ? loaded.state
        : (await loadRunState(before, deps, tx)).state;
    const now = deps.timeProvider.now();
    let decided;
    try {
      decided = decide(version.definitionJson, state, event, {
        newId: createUuidV7,
        now: now.toISOString(),
      });
    } catch (error) {
      if (error instanceof DecideError) {
        return Result.err(decideErrorToResult(error, event));
      }
      throw error;
    }

    const writer = new CommandWriter(
      before,
      history,
      version,
      workItem,
      now,
      deps,
      tx,
      steer,
    );
    for (const command of decided.commands) {
      await writer.apply(command);
    }
    await writer.notifyDecisionWaits();
    const written =
      writer.run === before
        ? before
        : await deps.pipelineRunRepo.save(writer.run, tx);
    let after = written;
    const messages = [...writer.messages];
    const queuedTaskIds = [...writer.queuedTaskIds];
    const endedSessionObjectKeys = new Set([
      ...hookSessions,
      ...writer.endedSessionObjectKeys,
    ]);
    const ownCompletion = detectRunCompletion(before, written);
    const completions: RunCompletion[] = ownCompletion ? [ownCompletion] : [];

    for (const dropped of writer.droppedVisits) {
      const outcome = await advancePipelineRun(
        pipelineRunId,
        { type: "task_dropped", ...dropped },
        deps,
        tx,
      );
      if (!outcome.ok) {
        return outcome;
      }
      after = outcome.value.run;
      messages.push(...outcome.value.messages);
      queuedTaskIds.push(...outcome.value.queuedTaskIds);
      for (const key of outcome.value.endedSessionObjectKeys) {
        endedSessionObjectKeys.add(key);
      }
      completions.push(...outcome.value.completions);
    }

    for (const conversationId of writer.conversationTurns) {
      completions.push(
        ...(await passConversationTurn(
          conversationId,
          deps,
          tx,
          endedSessionObjectKeys,
        )),
      );
    }

    if (ownCompletion) {
      const effects = await deps.pipelineRunEnded.ended(
        written,
        ownCompletion,
        tx,
      );
      messages.push(...effects.messages);
      queuedTaskIds.push(...effects.queuedTaskIds);
      for (const key of effects.endedSessionObjectKeys) {
        endedSessionObjectKeys.add(key);
      }
      completions.push(...effects.completions);
    }

    return Result.ok({
      run: after,
      completion: detectRunCompletion(before, after),
      completions,
      ignored: decided.ignored ?? null,
      messages,
      queuedTaskIds,
      endedSessionObjectKeys: [...endedSessionObjectKeys],
    });
  });
};
