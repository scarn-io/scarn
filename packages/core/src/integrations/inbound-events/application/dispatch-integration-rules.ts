import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { CoreError } from "@scarn/core/lib/errors";
import type { AutomationRepo } from "@scarn/core/pipeline-definitions/automation/application/automation-repo";
import type { AutomationEventRuleRepo } from "@scarn/core/pipeline-definitions/automation/application/automation-event-rule-repo";
import {
  fireRule,
  type FireRuleDeps,
} from "@scarn/core/pipeline-definitions/automation/application/fire-rule";
import {
  selectTargets,
  type AutomationEventContext,
} from "@scarn/core/pipeline-definitions/automation/application/automation-event-context";
import type { AutomationRule } from "@scarn/sdk/contracts/automation-document";
import { ZodError } from "zod";
import type { InboundEventProcessingContext } from "./inbound-event-adapter";
import type {
  InboundEventCompletion,
  InboundEventDispatch,
  InboundEventRepo,
} from "./inbound-event-repo";

export type DispatchIntegrationRulesDeps = {
  inboundEventRepo: InboundEventRepo;
  automation: {
    automationRepo: AutomationRepo;
    automationEventRuleRepo: AutomationEventRuleRepo;
    fireRule: FireRuleDeps;
  };
};

/** The dispatch reason an integration adapter replays on the next delivery attempt. */
export const RETRYABLE_DISPATCH = "retryable_dispatch";

/** Classifies a rule's thrown failure into its stored dispatch reason. */
// eslint-disable-next-line local/no-unknown-parameter-type -- exceptions are untrusted runtime values, not provider input
export const classifyDispatchFailure = (error: unknown): string => {
  if (error instanceof CoreError) return error.code;
  if (error instanceof ZodError) return "invalid_rule";
  if (
    error instanceof TypeError ||
    error instanceof RangeError ||
    error instanceof SyntaxError ||
    error instanceof ReferenceError
  )
    return error.name;
  const cause = error instanceof Error && error.cause ? error.cause : error;
  if (
    typeof cause === "object" &&
    cause !== null &&
    "code" in cause &&
    typeof cause.code === "string" &&
    /^(22|23|42)[A-Z0-9]{3}$/.test(cause.code)
  )
    return `database_${cause.code}`;
  return RETRYABLE_DISPATCH;
};

type IntegrationRule = Extract<
  AutomationRule,
  { event: `integrations.${string}` }
>;

const isIntegrationRule = (
  rule: AutomationRule,
  event: AutomationEventContext["event"],
): rule is IntegrationRule => rule.event === event;

/**
 * Fires every live rule for `context.event` in every enabled automation of
 * each project, each with its first matching route, recording one dispatch
 * per rule. Every rule's effects and decision commit independently. A
 * previously retryable rule that no longer exists is settled as
 * `rule_removed`. Returns every recorded dispatch and the projects whose
 * automations couldn't be listed.
 */
export const dispatchIntegrationRules = async (
  id: UuidV7,
  projects: { projectId: UuidV7; context: AutomationEventContext }[],
  deps: DispatchIntegrationRulesDeps,
  processing: InboundEventProcessingContext,
): Promise<{ completed: InboundEventDispatch[]; failures: unknown[] }> => {
  const { automationRepo, automationEventRuleRepo } = deps.automation;
  const failures: unknown[] = [];
  const dispatches: InboundEventDispatch[] = [];
  const enumeratedProjects = new Set<UuidV7>();
  for (const { projectId, context } of projects) {
    try {
      const automations =
        await automationRepo.listEnabledProjectAutomations(projectId);
      for (const { automation } of automations) {
        const liveRules = await automationEventRuleRepo.listLiveByAutomationId(
          automation.id,
        );
        for (const liveRule of liveRules) {
          if (liveRule.event !== context.event) continue;
          dispatches.push(
            await processing.dispatch(
              { projectId, automationId: automation.id, ruleKey: liveRule.key },
              async (tx) => {
                const current = await automationRepo.lockByKey(
                  projectId,
                  automation.key,
                  tx,
                );
                const version = current?.enabled
                  ? await automationRepo.loadLatestActiveVersion(
                      automation.id,
                      tx,
                    )
                  : null;
                const live =
                  await automationEventRuleRepo.listLiveByAutomationId(
                    automation.id,
                    tx,
                  );
                const rule = version?.document.rules.find(
                  (candidate): candidate is IntegrationRule =>
                    candidate.key === liveRule.key &&
                    isIntegrationRule(candidate, context.event),
                );
                const ownerRule = live.find(
                  (candidate) => candidate.id === liveRule.id,
                );
                if (!current?.enabled || !version || !rule || !ownerRule) {
                  return {
                    outcome: "skipped",
                    reason: "rule_removed",
                    taskId: null,
                    pipelineRunId: null,
                  };
                }
                const result = await fireRule(
                  {
                    projectId,
                    automationId: automation.id,
                    eventRule: {
                      eventRuleId: ownerRule.id,
                      concurrency: ownerRule.concurrency,
                      concurrencyGroupKeys: ownerRule.concurrencyGroupKeys,
                    },
                    ...(rule.conversation === undefined
                      ? {}
                      : { conversation: rule.conversation }),
                    ...(rule.concurrency.key === undefined
                      ? {}
                      : { concurrencyKey: rule.concurrency.key }),
                  },
                  selectTargets(rule, context)[0] ?? null,
                  context,
                  deps.automation.fireRule,
                  tx,
                );
                if (result.outcome === "failed") throw result.error;
                return {
                  outcome: result.outcome,
                  reason: result.reason,
                  taskId: result.taskId,
                  pipelineRunId: result.pipelineRunId,
                  ...("turnId" in result && result.turnId
                    ? { turnId: result.turnId }
                    : {}),
                };
              },
            ),
          );
        }
      }
      enumeratedProjects.add(projectId);
    } catch (error) {
      failures.push(error);
    }
  }
  const recorded = await deps.inboundEventRepo.listDispatches(
    id,
    processing.tx,
  );
  for (const prior of recorded) {
    if (
      prior.outcome === "failed" &&
      prior.reason === RETRYABLE_DISPATCH &&
      enumeratedProjects.has(prior.projectId) &&
      !dispatches.some(
        (dispatch) =>
          dispatch.projectId === prior.projectId &&
          dispatch.automationId === prior.automationId &&
          dispatch.ruleKey === prior.ruleKey,
      )
    ) {
      await processing.dispatch(
        {
          projectId: prior.projectId,
          automationId: prior.automationId,
          ruleKey: prior.ruleKey,
        },
        () =>
          Promise.resolve({
            outcome: "skipped",
            reason: "rule_removed",
            taskId: null,
            pipelineRunId: null,
          }),
      );
    }
  }
  return {
    completed: await deps.inboundEventRepo.listDispatches(id, processing.tx),
    failures,
  };
};

/**
 * The event's completion once rules dispatched: `failed` for a retry while
 * every decision is retryable, else `processed`.
 */
export const completionOfDispatches = (
  completed: InboundEventDispatch[],
): InboundEventCompletion =>
  completed.every(
    (dispatch) =>
      dispatch.outcome === "failed" && dispatch.reason === RETRYABLE_DISPATCH,
  )
    ? { status: "failed", reason: RETRYABLE_DISPATCH }
    : { status: "processed", reason: null };
