import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { CoreValidationError } from "@scarn/core/lib/errors";
import { enqueueStandaloneConversationTurn } from "@scarn/core/conversations/conversation/application/standalone-conversation-turns";
import type { PipelineGraphRepo } from "@scarn/core/pipeline-definitions/pipeline-graph/application/pipeline-graph-repo";
import type { StepDefinitionRepo } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-repo";
import type { CreatePipelineRunDeps } from "@scarn/core/pipeline-executions/pipeline-run/application/create-pipeline-run";
import { startNoWorkItemPipeline } from "@scarn/core/pipeline-executions/pipeline-run/application/start-no-work-item-pipeline";
import { lockEventRuleAdmission } from "@scarn/core/pipeline-executions/pipeline-run/infra/event-rule-admission-queries";
import {
  startTaskFromStepDefinition,
  stepWritesRepo,
  type StartTaskFromStepDefinitionDeps,
  type TaskEventRule,
  type TaskSchedule,
} from "@scarn/core/tasks/task/application/start-task-from-step-definition";
import type { FullConcurrencyGroup } from "@scarn/core/tasks/task/application/task-group";
import type {
  AutomationTargetJson,
  IntegrationEventRule,
} from "@scarn/sdk/contracts/automation-document";
import {
  resolveTargetArgs,
  resolveConversationKey,
  type AutomationEventContext,
} from "./automation-event-context";
import { automationEnablerCodeWriteError } from "./automation-code-write";

export type FireRuleDeps = StartTaskFromStepDefinitionDeps &
  Omit<CreatePipelineRunDeps, "userAuthz" | "dbExecutor"> & {
    stepDefinitionRepo: Pick<StepDefinitionRepo, "listLatestActiveByKeys">;
    pipelineGraphRepo: PipelineGraphRepo;
    systemAuthz: UserAuthorizationService;
  };

export type FireRuleOwner = {
  projectId: UuidV7;
  automationId: UuidV7;
} & (
  | { schedule: TaskSchedule; startedByUserId?: UuidV7 | null | undefined }
  | {
      eventRule: TaskEventRule;
      conversation?: IntegrationEventRule["conversation"];
    }
);

export type FireRuleResult =
  | {
      outcome: "started" | "held";
      taskId: UuidV7 | null;
      pipelineRunId: UuidV7 | null;
      reason: null;
      turnId?: UuidV7;
    }
  | {
      outcome: "skipped";
      taskId: null;
      pipelineRunId: null;
      reason: "skip_target" | "no_target";
    }
  | {
      outcome: "skipped";
      taskId: null;
      pipelineRunId: null;
      reason: "concurrency_full";
      group: FullConcurrencyGroup;
      heldBy: UuidV7[];
    }
  | {
      outcome: "failed";
      taskId: null;
      pipelineRunId: null;
      reason: string;
      error: Error;
    };

const failed = (error: Error & { code?: string }): FireRuleResult => ({
  outcome: "failed",
  taskId: null,
  pipelineRunId: null,
  reason: error.code ?? error.name,
  error,
});

const ownerGroup = (owner: FireRuleOwner): FullConcurrencyGroup =>
  "schedule" in owner
    ? { kind: "schedule", name: owner.schedule.scheduleId, scope: "" }
    : { kind: "event_rule", name: owner.eventRule.eventRuleId, scope: "" };

/**
 * Fires one selected no-work-item target in the caller's project transaction.
 * A target that writes to the repo fails with `CODE_WRITE_REQUIRED` when
 * whoever enabled the automation no longer holds `code:write`.
 */
export const fireRule = async (
  owner: FireRuleOwner,
  target: AutomationTargetJson | null,
  context: AutomationEventContext,
  deps: FireRuleDeps,
  tx: DbExecutor,
): Promise<FireRuleResult> => {
  if ("eventRule" in owner) {
    await lockEventRuleAdmission(
      { projectId: owner.projectId, eventRuleId: owner.eventRule.eventRuleId },
      tx,
    );
  }
  if (target === null || target.kind === "skip") {
    return {
      outcome: "skipped",
      taskId: null,
      pipelineRunId: null,
      reason: target === null ? "no_target" : "skip_target",
    };
  }
  if (target.kind !== "step" && target.kind !== "pipeline") {
    return failed(
      new CoreValidationError(
        `A no-work-item rule can't start a ${target.kind} target`,
        "AUTOMATION_DOCUMENT_INVALID",
      ),
    );
  }
  const input = resolveTargetArgs(target.args, context);
  let conversationKey: string | null = null;
  if ("eventRule" in owner && owner.conversation !== undefined) {
    try {
      conversationKey = resolveConversationKey(owner.conversation, context);
      if (conversationKey === null || conversationKey.trim() === "") {
        throw new Error("Conversation key must resolve to a non-empty string");
      }
    } catch (error) {
      return failed(
        new CoreValidationError(
          `The rule's conversation key is invalid: ${error instanceof Error ? error.message : String(error)}`,
          "AUTOMATION_CONVERSATION_KEY_INVALID",
        ),
      );
    }
  }
  if (
    "eventRule" in owner &&
    new TextEncoder().encode(JSON.stringify(input ?? {})).byteLength >
      256 * 1024
  ) {
    return failed(
      new CoreValidationError(
        "Resolved event rule arguments exceed 256 KiB",
        "ARGS_TOO_LARGE",
      ),
    );
  }
  if (target.kind === "pipeline") {
    const admission =
      "schedule" in owner
        ? {
            owner: { scheduleId: owner.schedule.scheduleId },
            limit: owner.schedule.concurrency,
            starter: {
              automationId: owner.automationId,
              schedule: {
                scheduleId: owner.schedule.scheduleId,
                scheduledFor: owner.schedule.scheduledFor,
              },
            },
          }
        : {
            owner: { eventRuleId: owner.eventRule.eventRuleId },
            limit: owner.eventRule.concurrency,
            starter: {
              automationId: owner.automationId,
              eventRuleId: owner.eventRule.eventRuleId,
            },
          };
    const started = await startNoWorkItemPipeline(
      {
        projectId: owner.projectId,
        pipelineKey: target.to,
        input: input ?? {},
        conversationKey,
        ...admission,
      },
      deps,
      tx,
    );
    if (started.outcome === "failed") return failed(started.error);
    if (started.outcome === "skipped") {
      return {
        outcome: "skipped",
        taskId: null,
        pipelineRunId: null,
        reason: "concurrency_full",
        group: ownerGroup(owner),
        heldBy: started.heldBy,
      };
    }
    return {
      outcome: started.outcome,
      taskId: null,
      pipelineRunId: started.run.id,
      reason: null,
    };
  }
  const [step] = await deps.stepDefinitionRepo.listLatestActiveByKeys(
    owner.projectId,
    [target.to],
    tx,
  );
  if (!step) {
    return failed(
      new CoreValidationError(
        `No active step definition has the key ${target.to}`,
        "AUTOMATION_STEP_NOT_FOUND",
      ),
    );
  }
  if (await stepWritesRepo(step, deps, tx)) {
    const refused = await automationEnablerCodeWriteError(
      owner.automationId,
      deps,
      tx,
    );
    if (refused) return failed(refused);
  }
  if (conversationKey !== null && "eventRule" in owner) {
    const repo = deps.standaloneConversationTurnRepo;
    if (!repo) {
      return failed(
        new CoreValidationError(
          "Standalone conversation storage is not configured",
          "STANDALONE_CONVERSATION_STORAGE_REQUIRED",
        ),
      );
    }
    const turn = await enqueueStandaloneConversationTurn(
      {
        projectId: owner.projectId,
        conversationKey,
        step,
        automationId: owner.automationId,
        eventRule: owner.eventRule,
        inputJson: input,
      },
      { ...deps, standaloneConversationTurnRepo: repo },
      tx,
    );
    if (turn.outcome === "failed") return failed(turn.error);
    if (turn.outcome === "skipped") {
      return {
        outcome: "skipped",
        taskId: null,
        pipelineRunId: null,
        reason: "concurrency_full",
        group: turn.error.group,
        heldBy: turn.error.heldBy,
      };
    }
    return {
      outcome: turn.outcome,
      turnId: turn.turnId,
      taskId: turn.task?.id ?? null,
      pipelineRunId: null,
      reason: null,
    };
  }
  const started = await startTaskFromStepDefinition(
    step,
    {
      projectId: owner.projectId,
      workItemId: null,
      ...("schedule" in owner
        ? { schedule: owner.schedule }
        : { eventRule: owner.eventRule }),
      inputJson: input,
      executionTimeoutSeconds: null,
      startedByUserId:
        "schedule" in owner ? (owner.startedByUserId ?? null) : null,
      startedByAutomationId: owner.automationId,
    },
    deps,
    tx,
  );
  if (!started.ok) {
    return {
      outcome: "skipped",
      taskId: null,
      pipelineRunId: null,
      reason: "concurrency_full",
      group: started.error.group,
      heldBy: started.error.heldBy,
    };
  }
  return {
    outcome:
      started.value.task.status === "waiting_for_concurrency_slot"
        ? "held"
        : "started",
    taskId: started.value.task.id,
    pipelineRunId: null,
    reason: null,
  };
};
