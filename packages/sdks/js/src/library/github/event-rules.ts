import {
  all,
  equal,
  onEvent,
  skip,
  type EventContext,
  type IntegrationEventOptions,
  type Rule,
  type RuleTargetArg,
} from "../../automations";
import type { Condition } from "../../pipelines/conditions";

type WorkflowRunEvent = "integrations.github.workflow_run";

export type OnWorkflowFailedOptions =
  IntegrationEventOptions<WorkflowRunEvent> & {
    /** GitHub Actions workflow name, not its YAML filename. */
    workflow: string;
    /** Defaults to `workflow-failed`; override for multiple rules in one automation. */
    key?: string;
    to: RuleTargetArg<WorkflowRunEvent>;
    /** Additional filter, combined with the workflow name, action and conclusion. */
    when?: (r: EventContext<WorkflowRunEvent>) => Condition;
  };

/** A normal workflow_run rule; no synthetic event or implicit bot/branch filtering. */
export function onWorkflowFailed(
  options: OnWorkflowFailedOptions,
): Rule<WorkflowRunEvent> {
  return onEvent({
    key: options.key ?? "workflow-failed",
    event: "integrations.github.workflow_run",
    concurrency: options.concurrency,
    conversation: options.conversation,
    routes: [
      {
        when: (r) => {
          const failed = all(
            equal(r.event.github.action, "completed"),
            equal(r.event.payload.workflow_run.conclusion, "failure"),
            equal(r.event.payload.workflow_run.name, options.workflow),
          );
          return options.when ? all(failed, options.when(r)) : failed;
        },
        to: options.to,
      },
    ],
    otherwise: skip,
  });
}
