import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { createAppContext } from "@/lib/di";
import { startNoWorkItemPipeline } from "@/pipeline-executions/pipeline-run/application/start-no-work-item-pipeline";
import { startTaskFromStepDefinition } from "@/tasks/task/application/start-task-from-step-definition";
import { fixedTimeProvider } from "tests/utils";
import { fireRule } from "@/pipeline-definitions/automation/application/fire-rule";
import type { AutomationEventContext } from "@/pipeline-definitions/automation/application/automation-event-context";
import type { AutomationTargetJson, IntegrationEventRule } from "@scarn/sdk/contracts/automation-document";

const context = createAppContext({
  timeProvider: fixedTimeProvider(new Date("2026-11-02T09:00:00.000Z")),
});

export type EventRuleStart = {
  projectId: UuidV7;
  automationId: UuidV7;
  eventRuleId: UuidV7;
  concurrency: { max: number; waiting: number };
  concurrencyGroupKeys: readonly string[];
  conversation?: IntegrationEventRule["conversation"];
};

export const fireEventRuleTarget = async (
  start: EventRuleStart,
  target: AutomationTargetJson | null,
  event: AutomationEventContext,
) =>
  await getDb().transaction(async (tx) =>
    await fireRule(
      {
        projectId: start.projectId,
        automationId: start.automationId,
        ...(start.conversation === undefined ? {} : { conversation: start.conversation }),
        eventRule: {
          eventRuleId: start.eventRuleId,
          concurrency: start.concurrency,
          concurrencyGroupKeys: start.concurrencyGroupKeys,
        },
      },
      target,
      event,
      context,
      tx,
    ),
  );

/** Exercises the internal starter seam until public event dispatch is introduced. */
export const startEventRulePipeline = async (
  start: EventRuleStart,
  pipelineKey: string,
) =>
  await getDb().transaction(async (tx) =>
    await startNoWorkItemPipeline(
      {
        projectId: start.projectId,
        pipelineKey,
        input: {},
        owner: { eventRuleId: start.eventRuleId, scope: "" },
        limit: start.concurrency,
        starter: {
          automationId: start.automationId,
          eventRuleId: start.eventRuleId,
        },
      },
      context,
      tx,
    ),
  );

export const startEventRuleTask = async (
  start: EventRuleStart,
  stepId: UuidV7,
) => {
  const step = await context.stepDefinitionRepo.load(stepId);
  if (!step) throw new Error("Expected a step definition");
  return await getDb().transaction(async (tx) =>
    await startTaskFromStepDefinition(
      step,
      {
        projectId: start.projectId,
        workItemId: null,
        eventRule: {
          eventRuleId: start.eventRuleId,
          concurrency: start.concurrency,
          scope: "",
          concurrencyGroupKeys: start.concurrencyGroupKeys,
        },
        inputJson: {},
        executionTimeoutSeconds: null,
        startedByUserId: null,
        startedByAutomationId: start.automationId,
      },
      context,
      tx,
    ),
  );
};
