import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { CoreValidationError } from "@scarn/core/lib/errors";
import type { PipelineGraphRepo } from "@scarn/core/pipeline-definitions/pipeline-graph/application/pipeline-graph-repo";
import type { CreatePipelineRunDeps } from "@scarn/core/pipeline-executions/pipeline-run/application/create-pipeline-run";
import { startNoWorkItemPipeline } from "@scarn/core/pipeline-executions/pipeline-run/application/start-no-work-item-pipeline";
import type { StepDefinitionRepo } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-repo";
import {
  startTaskFromStepDefinition,
  type StartTaskDeps,
} from "@scarn/core/tasks/task/application/start-task-from-step-definition";
import type { FullConcurrencyGroup } from "@scarn/core/tasks/task/application/task-group";
import type {
  AutomationTargetJson,
  ScheduleRule,
} from "@scarn/sdk/contracts/automation-document";
import type { AutomationScheduleEntity } from "../domain/automation-schedule-entity";
import type { ResolvedAutomation } from "./automation-repo";
import type { AutomationScheduleRepo } from "./automation-schedule-repo";
import {
  resolveTargetArgs,
  selectTargets,
  type ScheduleEventContext,
} from "./automation-event-context";

export type FireScheduleDeps = StartTaskDeps &
  Omit<CreatePipelineRunDeps, "userAuthz" | "dbExecutor"> & {
    stepDefinitionRepo: Pick<StepDefinitionRepo, "listLatestActiveByKeys">;
    pipelineGraphRepo: PipelineGraphRepo;
    automationScheduleRepo: Pick<
      AutomationScheduleRepo,
      "recordFired" | "recordSkipped"
    >;
    /** The system actor: a scheduled run acts without a user's permissions. */
    systemAuthz: UserAuthorizationService;
  };

export type FireScheduleInput = {
  schedule: AutomationScheduleEntity;
  /** The schedule's automation with its latest version, whose rule fires. */
  automation: ResolvedAutomation;
  /** The cron time this run is for (`now` for Run now). */
  scheduledFor: Date;
  /** The person who asked for the run (Run now); null for the tick. */
  startedByUserId?: UuidV7 | null | undefined;
  /**
   * Whether a full concurrency group counts as a skip on the schedule
   * summary. True for the tick; Run now passes false, as a person's click
   * isn't a missed cron time.
   */
  recordSkip?: boolean;
};

export type FireScheduleResult =
  /**
   * The rule ran: `taskId` is the Task it started, `pipelineRunId` the
   * pipeline run it started or held; both null when it routed to `skip` or
   * to nothing.
   */
  | { outcome: "fired"; taskId: UuidV7 | null; pipelineRunId: UuidV7 | null }
  /**
   * A concurrency group of the Task is full (the schedule's, or its step's
   * project-wide one); `heldBy` are the Tasks holding it, oldest first. For
   * a pipeline target, the schedule has `max` runs started and `waiting`
   * held; `heldBy` are those runs.
   */
  | { outcome: "skipped"; group: FullConcurrencyGroup; heldBy: UuidV7[] };

const scheduleRuleOf = (
  { automation, latestVersion }: ResolvedAutomation,
  schedule: AutomationScheduleEntity,
): ScheduleRule => {
  const rule = latestVersion?.document.rules.find(
    (each): each is ScheduleRule =>
      each.event === "schedule" && each.key === schedule.key,
  );
  if (!rule) {
    throw new CoreValidationError(
      `Automation ${automation.key} has no schedule rule with the key ${schedule.key}`,
      "AUTOMATION_SCHEDULE_RULE_NOT_FOUND",
    );
  }
  return rule;
};

/** The one target a schedule rule picks; it may start at most one Task per run. */
const targetOf = (
  rule: ScheduleRule,
  context: ScheduleEventContext,
): AutomationTargetJson | null => {
  const targets = selectTargets(rule, context);
  if (targets.length > 1) {
    throw new CoreValidationError(
      `Schedule rule ${rule.key} matched ${String(targets.length)} routes; a schedule starts at most one Task per run`,
      "AUTOMATION_SCHEDULE_MANY_TARGETS",
    );
  }
  return targets[0] ?? null;
};

const latestOf = (a: Date | null, b: Date | null): Date | null =>
  a === null ? b : b === null || a >= b ? a : b;

/**
 * Starts the pipeline a schedule rule picked, with no work item, owned by
 * the schedule: `admit` against the schedule's `max`/`waiting` says whether
 * the run starts now, is created held, or the tick is skipped (decision 13).
 */
const firePipeline = async (
  target: Extract<AutomationTargetJson, { kind: "pipeline" }>,
  {
    schedule,
    automation,
    scheduledFor,
    recordSkip,
  }: Pick<FireScheduleInput, "schedule" | "automation" | "scheduledFor"> & {
    recordSkip: boolean;
  },
  context: ScheduleEventContext,
  deps: FireScheduleDeps,
  tx: DbExecutor,
): Promise<FireScheduleResult> => {
  const now = deps.timeProvider.now();
  const started = await startNoWorkItemPipeline(
    {
      projectId: automation.automation.projectId,
      pipelineKey: target.to,
      input: resolveTargetArgs(target.args, context) ?? {},
      owner: { scheduleId: schedule.id },
      limit: schedule.concurrency,
      starter: {
        automationId: automation.automation.id,
        schedule: { scheduleId: schedule.id, scheduledFor },
      },
    },
    deps,
    tx,
  );
  if (started.outcome === "failed") {
    throw started.error;
  }
  if (started.outcome === "skipped") {
    if (recordSkip) {
      await deps.automationScheduleRepo.recordSkipped(schedule.id, now, tx);
    }
    return {
      outcome: "skipped",
      group: { kind: "schedule", name: schedule.id, scope: "" },
      heldBy: started.heldBy,
    };
  }
  await deps.automationScheduleRepo.recordFired(schedule.id, now, tx);
  return { outcome: "fired", taskId: null, pipelineRunId: started.run.id };
};

/**
 * Fires one schedule for `scheduledFor`, in `tx`: runs its rule from the
 * automation's latest version with the `event.schedule` refs
 * (`previousScheduledFor` is the latest succeeded run's) and starts the
 * picked step as a Task owned by the schedule, with no work item (a picked
 * pipeline goes through `firePipeline` and run admission instead). The Task
 * arrives at the schedule's concurrency group, not its step's: a full group
 * starts nothing and records a skip (unless `recordSkip` is false); otherwise the fire is recorded, as it is
 * for a `skip` route. No activity lines are written. Start failures (step
 * gone, invalid args, a second run for the same `scheduledFor`) throw, for the
 * caller to roll back. Wake-ups go to the caller's `runWithWorkNotifyScope`.
 */
export const fireSchedule = async (
  {
    schedule,
    automation,
    scheduledFor,
    startedByUserId,
    recordSkip = true,
  }: FireScheduleInput,
  deps: FireScheduleDeps,
  tx: DbExecutor,
): Promise<FireScheduleResult> => {
  const rule = scheduleRuleOf(automation, schedule);
  const previous = latestOf(
    await deps.taskRepo.findLatestSucceededScheduledFor(schedule.id, tx),
    await deps.pipelineRunRepo.findLatestSucceededScheduledFor(schedule.id, tx),
  );
  const context: ScheduleEventContext = {
    event: "schedule",
    schedule: {
      key: schedule.key,
      scheduledFor: scheduledFor.toISOString(),
      previousScheduledFor: previous?.toISOString() ?? null,
      timezone: schedule.timezone,
    },
  };
  const target = targetOf(rule, context);
  const now = deps.timeProvider.now();
  if (target?.kind === "pipeline") {
    return await firePipeline(
      target,
      { schedule, automation, scheduledFor, recordSkip },
      context,
      deps,
      tx,
    );
  }
  if (target?.kind !== "step") {
    if (target && target.kind !== "skip") {
      throw new CoreValidationError(
        `A schedule rule can't start a ${target.kind} target`,
        "AUTOMATION_DOCUMENT_INVALID",
      );
    }
    await deps.automationScheduleRepo.recordFired(schedule.id, now, tx);
    return { outcome: "fired", taskId: null, pipelineRunId: null };
  }
  const projectId = automation.automation.projectId;
  const [stepDefinition] = await deps.stepDefinitionRepo.listLatestActiveByKeys(
    projectId,
    [target.to],
    tx,
  );
  if (!stepDefinition) {
    throw new CoreValidationError(
      `No active step definition has the key ${target.to}`,
      "AUTOMATION_STEP_NOT_FOUND",
    );
  }
  const started = await startTaskFromStepDefinition(
    stepDefinition,
    {
      projectId,
      workItemId: null,
      schedule: {
        scheduleId: schedule.id,
        scheduledFor,
        concurrency: schedule.concurrency,
        concurrencyGroupKeys: schedule.concurrencyGroupKeys,
      },
      inputJson: resolveTargetArgs(target.args, context),
      executionTimeoutSeconds: null,
      startedByUserId: startedByUserId ?? null,
      startedByAutomationId: automation.automation.id,
    },
    deps,
    tx,
  );
  if (!started.ok) {
    if (recordSkip) {
      await deps.automationScheduleRepo.recordSkipped(schedule.id, now, tx);
    }
    return {
      outcome: "skipped",
      group: started.error.group,
      heldBy: started.error.heldBy,
    };
  }
  await deps.automationScheduleRepo.recordFired(schedule.id, now, tx);
  return {
    outcome: "fired",
    taskId: started.value.task.id,
    pipelineRunId: null,
  };
};
