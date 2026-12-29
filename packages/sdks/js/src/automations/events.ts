/**
 * The automation events, scopes and subjects, typed against the generated
 * `AutomationDocument`, and the predicates authoring uses to tell what a
 * rule's event carries. The server's copies live with the automation
 * document in `@scarn/shared-core/automations` (the SDK imports no workspace
 * package); `packages/shared-core/tests/pipelines/sdk-copies.test.ts` runs
 * both on the same cases.
 */
import type {
  AutomationDocument,
  AutomationRule,
  AutomationTargetDocument,
  GitHubEventRule,
  ScheduleConcurrency,
} from "../generated/types.gen";
import { NODE_ID_PATTERN } from "../pipelines/node-id";

export type { AutomationDocument, ScheduleConcurrency };

export type AutomationScope = AutomationDocument["scope"];
export type AutomationEvent = AutomationRule["event"];
/** Events of a work-item automation: about its own work item and its child work items. */
export type WorkItemAutomationEvent = Extract<
  AutomationEvent,
  "self.attached" | `child.${string}`
>;
/** Events of a project automation. */
export type ProjectAutomationEvent = Exclude<
  AutomationEvent,
  WorkItemAutomationEvent
>;
export type GitHubAutomationEvent = GitHubEventRule["event"];
/** Which work item a started Task or pipeline run is for. */
export type AutomationSubject = NonNullable<
  Extract<AutomationTargetDocument, { kind: "step" }>["on"]
>;

/** Integration deliveries allow a small bounded backlog by default. */
export const DEFAULT_INTEGRATION_CONCURRENCY: ScheduleConcurrency = {
  max: 3,
  waiting: 20,
};

/** How many named concurrency groups one rule may join. */
export const MAX_RULE_CONCURRENCY_GROUPS = 1;

export const RULE_KEY_PATTERN = NODE_ID_PATTERN;

/** The scope whose automations react to `event`. */
export function scopeOfEvent(event: AutomationEvent): AutomationScope {
  return event === "self.attached" || eventHasChild(event)
    ? "workItem"
    : "project";
}

/** Whether `event` has a `child` work item. */
export function eventHasChild(event: AutomationEvent): boolean {
  return event.startsWith("child.");
}

/**
 * Whether `event` comes from an integration (GitHub, Slack mentions): its
 * rules take `concurrency`, `conversation` and first-match routes.
 */
export function isIntegrationEvent(event: string): boolean {
  return event.startsWith("integrations.");
}

/** Whether `event` is about a work item, so its targets start for one (`on`). */
export function eventHasWorkItem(event: AutomationEvent): boolean {
  return event !== "schedule" && !isIntegrationEvent(event);
}
