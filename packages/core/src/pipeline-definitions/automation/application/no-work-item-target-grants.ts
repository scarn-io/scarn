import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { StepDefinitionRepo } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-repo";
import type { PipelineGraphVersionEntity } from "@scarn/core/pipeline-definitions/pipeline-graph/domain/pipeline-graph-version-entity";
import {
  eventHasWorkItem,
  type AutomationDocument,
  type AutomationEvent,
} from "@scarn/shared-core/automations";
import type { ValidationError } from "@scarn/shared-core/pipelines";
import { workItemScopedGrants } from "@scarn/core/tasks/task/domain/grants";
import { type Grant } from "@scarn/core/tasks/task/contracts/grants";

/** How a warning names a run started by `event`. */
const runOf = (event: AutomationEvent) =>
  event === "schedule" ? "a scheduled run" : `a ${event} run`;

/**
 * Every step or pipeline target of each rule whose event has no work item
 * (`schedule`, `slack.mention`), with its path.
 */
const noWorkItemTargetsOf = (document: AutomationDocument) =>
  document.rules.flatMap((rule, ruleIndex) =>
    eventHasWorkItem(rule.event)
      ? []
      : [
          ...rule.next.routes.map((target, index) => ({
            rule,
            ruleIndex,
            target,
            path: `routes/${String(index)}`,
          })),
          ...(rule.next.otherwise
            ? [
                {
                  rule,
                  ruleIndex,
                  target: rule.next.otherwise,
                  path: "otherwise",
                },
              ]
            : []),
        ],
  );

/**
 * A pipeline run started by an event with no work item (a schedule, a Slack
 * mention) keeps only its steps' `project` grants (decision 7). Unlike a
 * scheduled step, that doesn't fail the publish: one warning per pinned step
 * with `self`/`children` grants, per event that targets the pipeline.
 */
export const noWorkItemPipelineGrantWarnings = async (
  document: AutomationDocument,
  pipelineVersions: ReadonlyMap<string, PipelineGraphVersionEntity>,
  deps: { stepDefinitionRepo: Pick<StepDefinitionRepo, "loadMany"> },
  tx: DbExecutor,
): Promise<string[]> => {
  const targeted = [
    ...new Map(
      noWorkItemTargetsOf(document).flatMap(({ rule, target }) =>
        target.kind === "pipeline"
          ? [
              [
                `${rule.event}\u0000${target.to}`,
                { event: rule.event, pipelineKey: target.to },
              ] as const,
            ]
          : [],
      ),
    ).values(),
  ];
  const pinned = targeted.flatMap(({ event, pipelineKey }) =>
    (pipelineVersions.get(pipelineKey)?.steps ?? []).map((step) => ({
      event,
      pipelineKey,
      ...step,
    })),
  );
  const definitions = new Map(
    (
      await deps.stepDefinitionRepo.loadMany(
        [...new Set(pinned.map((step) => step.stepDefinitionId))],
        tx,
      )
    ).map((definition) => [definition.id, definition]),
  );
  return pinned.flatMap(({ event, pipelineKey, stepKey, stepDefinitionId }) => {
    const scopes = [
      ...new Set(
        workItemScopedGrants(
          definitions.get(stepDefinitionId)?.grants ?? [],
        ).map((grant) => grant.scope),
      ),
    ];
    return scopes.length === 0
      ? []
      : [
          `pipeline "${pipelineKey}" step "${stepKey}" has ${scopes.join(" and ")} grants, which ${runOf(event)} (no work item) won't get`,
        ];
  });
};

/**
 * A scheduled Task has no work item, so it keeps only its step's `project`
 * grants: a `schedule` rule may not start a step with grants on `self` or
 * `children`, which would silently do nothing. (A `slack.mention` rule can't
 * target a step at all.)
 */
export const scheduledStepGrantErrors = (
  document: AutomationDocument,
  grantsByStep: ReadonlyMap<string, readonly Grant[]>,
): ValidationError[] =>
  noWorkItemTargetsOf(document).flatMap(({ rule, ruleIndex, target, path }) => {
    if (target.kind !== "step") {
      return [];
    }
    const offending = workItemScopedGrants(grantsByStep.get(target.to) ?? []);
    if (offending.length === 0) {
      return [];
    }
    return [
      {
        code: "schema" as const,
        path: `/rules/${String(ruleIndex)}/next/${path}/to`,
        message: `${rule.event === "schedule" ? "Schedule" : rule.event} rule '${rule.key}' starts step '${target.to}', which has grants ${runOf(rule.event)} can't use: ${offending.map((grant) => `${grant.action} on ${grant.scope}`).join(", ")}`,
        hint: `${runOf(rule.event)} has no work item; give the step only \`project\` grants`,
      },
    ];
  });
