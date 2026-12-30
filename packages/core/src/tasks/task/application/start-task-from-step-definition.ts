import type { ChatConcurrencyDeclarer } from "@scarn/core/conversations/chat-config/domain/chat-concurrency";
import { lockEventRuleAdmission } from "@scarn/core/pipeline-executions/pipeline-run/infra/event-rule-admission-queries";
import type { ChatConfig } from "@scarn/core/conversations/chat-config/contracts/chat-config";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { AnyJsonValue } from "@scarn/core/common/contracts/json";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { resolveRepoConfig } from "@scarn/shared-core/steps";
import { InvariantViolationError } from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { TaskExecutionConfigRepo } from "@scarn/core/tasks/task-execution-config/application/task-execution-config-repo";
import {
  buildTaskInstructionsFromStepDefinition,
  type TaskInstructions,
} from "@scarn/core/pipeline-definitions/step-definition/domain/build-task-instructions-from-step-definition";
import type { StepDefinitionEntity } from "@scarn/core/pipeline-definitions/step-definition/domain/step-definition-entity";
import type { StepConcurrency } from "@scarn/core/pipeline-definitions/step-definition/contracts/step-definition-terms";
import { TaskExecutionConfigEntity } from "@scarn/core/tasks/task-execution-config/domain/task-execution-config-entity";
import type { LogArchive } from "@scarn/core/tasks/task/contracts/log-archive";
import type { TaskRunRepo } from "@scarn/core/tasks/task-run/application/task-run-repo";
import type { WorkNotifier } from "@scarn/core/tasks/task-run/application/work-notifier";
import type { TaskRunEntity } from "@scarn/core/tasks/task-run/domain/task-run-entity";
import type { WorkItemBlockRepo } from "@scarn/core/work-items/work-item-block/application/work-item-block-repo";
import type { ScheduleConcurrency } from "@scarn/shared-core/automations";
import { TaskEntity } from "../domain/task-entity";
import { type TaskStatus } from "../contracts/task-status";
import { taskMaxTurns } from "../domain/task-turns";
import { withRepoWrite } from "../domain/grants";
import { type Grant } from "../contracts/grants";
import { ConcurrencyGroupFullError, type TaskGroup } from "./task-group";
import type { TaskRepo } from "./task-repo";
import { followUpRunBase } from "./follow-up";

export type StartTaskDeps = {
  taskRepo: TaskRepo;
  taskRunRepo: TaskRunRepo;
  workItemBlockRepo: WorkItemBlockRepo;
  taskGroup: Pick<TaskGroup, "arrive" | "groupsOf">;
  timeProvider: TimeProvider;
  workNotifier: WorkNotifier;
};

export type StartTaskFromStepDefinitionDeps = StartTaskDeps & {
  taskExecutionConfigRepo: Pick<TaskExecutionConfigRepo, "load">;
};

/**
 * The step key and limit of a step-definition Task's own concurrency group,
 * and the named groups its version joins.
 */
export type TaskConcurrencyGroup = {
  stepKey: string;
  concurrency: StepConcurrency | null;
  namedGroups: readonly string[];
};

export type StandaloneTaskSpec = TaskInstructions & {
  stepDefinitionId: UuidV7 | null;
  retryJson: AnyJsonValue | null;
  grants: readonly Grant[];
  /** The step's `turns.max`; null (default mode) for a step without turns or a prompt Task. */
  maxTurns: number | null;
  /** Omitted means `always`; see `shouldArchiveRunLog`. */
  logArchive?: LogArchive | undefined;
  /** null for a prompt Task, which skips concurrency groups. */
  concurrencyGroup: TaskConcurrencyGroup | null;
  /** Whether the step declares `grantRequests`; ignored for a prompt Task. */
  stepGrantRequests?: boolean | undefined;
};

/**
 * The schedule that owns a scheduled Task, the cron time it runs for, the
 * schedule's concurrency limit and the named groups its rule joins.
 */
export type TaskSchedule = {
  scheduleId: UuidV7;
  scheduledFor: Date;
  concurrency: ScheduleConcurrency;
  concurrencyGroupKeys: readonly string[];
};

export type TaskEventRule = {
  eventRuleId: UuidV7;
  concurrency: { max: number; waiting: number };
  /** The admission scope: the rule's resolved `concurrency.key`, or `''` without one. */
  scope: string;
  concurrencyGroupKeys: readonly string[];
};

/**
 * What a standalone Task runs on: a work item, a conversation (a chat when
 * `chatConfig` marks it one), or nothing but its schedule.
 */
export type StandaloneTaskSubject =
  | { workItemId: UuidV7 }
  | {
      workItemId: null;
      conversationId: UuidV7;
      chatConfig?: ChatConfig | null | undefined;
      /** The groups a starting chat's config declares (`chatConcurrencyDeclarer`). */
      chatConcurrency?: ChatConcurrencyDeclarer | null | undefined;
      eventRule?: TaskEventRule | undefined;
    }
  | { workItemId: null; schedule: TaskSchedule }
  | { workItemId: null; eventRule: TaskEventRule };

export type StandaloneTaskStart = StandaloneTaskSubject & {
  projectId: UuidV7;
  inputJson: AnyJsonValue | null;
  executionTimeoutSeconds: number | null;
  startedByUserId: UuidV7 | null;
  /** The automation starting the Task; omitted for a person's start. */
  startedByAutomationId?: UuidV7 | null | undefined;
  /** The project integration starting the Task (a Slack chat); omitted otherwise. */
  startedByIntegrationId?: UuidV7 | null | undefined;
};

export type StartedTask = { task: TaskEntity; run: TaskRunEntity | null };

/**
 * Creates a standalone Task on `workItemId`, a chat's Task on its
 * conversation (no blockers; the groups its chat config declares, and a
 * full one's 409 names every holder), or a schedule's Task (no
 * blockers; the schedule's concurrency group instead of the step's), in
 * `tx`. Its input is the caller's input as given; the agent reads the work
 * item live. A step-definition or scheduled Task first arrives at its
 * concurrency group (`TaskGroup.arrive`): a full group
 * creates nothing and returns `ConcurrencyGroupFullError`, and one with no
 * place but room to wait creates the Task `waiting_for_concurrency_slot`,
 * with no run. Otherwise, on a ready item it gets its first run (`initial`);
 * on a blocked one it is `waiting_for_work` with no run, and
 * `startReadyWork` queues the run once the item's blockers close.
 */
export const startTask = async (
  spec: StandaloneTaskSpec,
  start: StandaloneTaskStart,
  deps: StartTaskDeps,
  tx: DbExecutor,
  turn: { reservationId?: UuidV7; previousTaskId?: UuidV7 | null } = {},
): Promise<Result<StartedTask, ConcurrencyGroupFullError>> => {
  const { concurrencyGroup, ...instructions } = spec;
  const { workItemId } = start;
  const schedule = "schedule" in start ? start.schedule : null;
  const eventRule = "eventRule" in start ? start.eventRule : null;
  if (eventRule) {
    await lockEventRuleAdmission(
      {
        projectId: start.projectId,
        eventRuleId: eventRule.eventRuleId,
        scope: eventRule.scope,
      },
      tx,
    );
  }
  const chat = "conversationId" in start ? start.chatConcurrency : null;
  const memberships = await deps.taskGroup.groupsOf(
    { projectId: start.projectId, workItemId, pipelineRunId: null },
    { step: concurrencyGroup, schedule, eventRule, chat },
    tx,
  );
  const arrival = await deps.taskGroup.arrive(memberships, tx, {
    ...(turn.reservationId ? { reservationId: turn.reservationId } : {}),
  });
  if (arrival.decision === "drop") {
    return Result.err(
      new ConcurrencyGroupFullError(
        arrival.group,
        arrival.heldBy,
        "conversationId" in start ? arrival.holders : [],
      ),
    );
  }
  const blocked =
    workItemId !== null &&
    (await deps.workItemBlockRepo.listIdsWithOpenBlockers([workItemId], tx))
      .length > 0;
  const status: TaskStatus =
    arrival.decision === "wait"
      ? "waiting_for_concurrency_slot"
      : blocked
        ? "waiting_for_work"
        : "queued";
  const now = deps.timeProvider.now();
  const task = await deps.taskRepo.create(
    TaskEntity.create({
      projectId: start.projectId,
      workItemId,
      conversationId: "conversationId" in start ? start.conversationId : null,
      chatConfig: "conversationId" in start ? start.chatConfig : null,
      ...instructions,
      inputJson: start.inputJson,
      executionTimeoutSeconds: start.executionTimeoutSeconds,
      status,
      startedByUserId: start.startedByUserId,
      startedByAutomationId: start.startedByAutomationId ?? null,
      startedByIntegrationId: start.startedByIntegrationId ?? null,
      startedByScheduleId: schedule?.scheduleId ?? null,
      startedByEventRuleId: eventRule?.eventRuleId ?? null,
      scheduledFor: schedule?.scheduledFor ?? null,
      previousTaskId: turn.previousTaskId ?? null,
      createdAt: now,
    }),
    tx,
  );
  await deps.taskRepo.addMemberships(task, memberships, tx);
  if (status !== "queued") return Result.ok({ task, run: null });
  const run = await deps.taskRunRepo.create(
    task.startRun({
      status: "queued",
      ...(turn.previousTaskId
        ? await followUpRunBase(turn.previousTaskId, deps, tx)
        : {}),
      now,
    }),
    tx,
  );
  deps.workNotifier.enqueued(run.projectId);
  return Result.ok({ task, run });
};

/**
 * A prompt Task's execution config (decision 8): the repo default with git
 * `readOnly`, or with `repoWrite` the default `readWrite` with
 * `WorkBranch.create()`. That default is the empty config, which is never
 * stored (`isEmpty`), so such a Task keeps a `null` config.
 */
export const promptTaskExecutionConfig = (
  projectId: UuidV7,
  repoWrite: boolean,
): TaskExecutionConfigEntity =>
  TaskExecutionConfigEntity.create({
    projectId,
    content: {
      environment: null,
      git: repoWrite
        ? { mode: "readWrite", workBranch: { kind: "create" } }
        : { mode: "readOnly" },
      mcp: null,
      healthChecks: null,
    },
  });

/**
 * A prompt Task's spec: an agent with no step definition, result schema,
 * retry policy, grants, turns or concurrency group: a hand-over ends it.
 */
export const promptTaskSpec = (
  prompt: string,
  taskExecutionConfigId: UuidV7 | null = null,
): StandaloneTaskSpec => ({
  kind: "agent",
  prompt,
  name: null,
  resultSchemaJson: null,
  taskExecutionConfigId,
  stepDefinitionId: null,
  retryJson: null,
  grants: [],
  maxTurns: null,
  concurrencyGroup: null,
});

/**
 * Whether a step running on `config` writes to the repo: its repo mode is
 * `readWrite`. A `null` config, or one with no `git`, runs on the default
 * repo mode, which is `readWrite`.
 */
export const configWritesRepo = (
  config: Pick<TaskExecutionConfigEntity, "git"> | null,
): boolean => (config?.git ?? resolveRepoConfig()).mode === "readWrite";

/**
 * Whether `stepDefinition`'s Tasks hold the repo grant: its execution config
 * (`configWritesRepo`) uses `readWrite`.
 */
export const stepWritesRepo = async (
  stepDefinition: Pick<StepDefinitionEntity, "taskExecutionConfigId">,
  deps: { taskExecutionConfigRepo: Pick<TaskExecutionConfigRepo, "load"> },
  tx: DbExecutor,
): Promise<boolean> => {
  if (stepDefinition.taskExecutionConfigId === null) {
    return configWritesRepo(null);
  }
  const config = await deps.taskExecutionConfigRepo.load(
    stepDefinition.taskExecutionConfigId,
    tx,
  );
  if (config === null) {
    throw new InvariantViolationError(
      `Task execution config ${stepDefinition.taskExecutionConfigId} not found`,
      "TASK_EXECUTION_CONFIG_NOT_FOUND",
    );
  }
  return configWritesRepo(config);
};

/**
 * A step-definition version's instructions, name, execution config, `retry`
 * policy, grants, `maxTurns` (null without turns), log
 * setting and concurrency group, as a standalone Task copies them. With
 * `repoWrite` (`stepWritesRepo`) the Task also holds the repo grant.
 */
export const stepDefinitionTaskSpec = (
  stepDefinition: StepDefinitionEntity,
  repoWrite: boolean,
): StandaloneTaskSpec => ({
  stepDefinitionId: stepDefinition.id,
  ...buildTaskInstructionsFromStepDefinition(stepDefinition),
  retryJson:
    stepDefinition.retry.length === 0
      ? null
      : stepDefinition.retry.map((entry) => ({
          on: [...entry.on],
          maxAttempts: entry.maxAttempts,
        })),
  grants: withRepoWrite(stepDefinition.grants, repoWrite),
  stepGrantRequests: stepDefinition.grantRequests,
  maxTurns: taskMaxTurns(stepDefinition.maxTurns),
  logArchive: stepDefinition.logArchive,
  concurrencyGroup: {
    stepKey: stepDefinition.key,
    concurrency: stepDefinition.concurrency,
    namedGroups: stepDefinition.concurrencyGroups,
  },
});

/** Creates a standalone Task from a step-definition version (see `startTask`). */
export const startTaskFromStepDefinition = async (
  stepDefinition: StepDefinitionEntity,
  start: StandaloneTaskStart,
  deps: StartTaskFromStepDefinitionDeps,
  tx: DbExecutor,
): Promise<Result<StartedTask, ConcurrencyGroupFullError>> =>
  await startTask(
    stepDefinitionTaskSpec(
      stepDefinition,
      await stepWritesRepo(stepDefinition, deps, tx),
    ),
    start,
    deps,
    tx,
  );
