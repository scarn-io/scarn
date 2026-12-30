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

/** Every automation event; the SDK's copy of the shared-core allowlist. */
export const AUTOMATION_EVENTS = [
  "self.attached",
  "child.created",
  "child.ready",
  "child.closed",
  "workItem.created",
  "workItem.ready",
  "workItem.label.added",
  "schedule",
  "integrations.slack.mention",
  "integrations.github.issues",
  "integrations.github.issue_comment",
  "integrations.github.pull_request",
  "integrations.github.workflow_run",
  "integrations.github.check_suite",
  "integrations.github.check_run",
] as const satisfies readonly AutomationEvent[];

/** GitHub webhook events supported by project automations; the SDK's copy of shared-core's. */
export const GITHUB_AUTOMATION_EVENTS = [
  "integrations.github.issues",
  "integrations.github.issue_comment",
  "integrations.github.pull_request",
  "integrations.github.workflow_run",
  "integrations.github.check_suite",
  "integrations.github.check_run",
] as const satisfies readonly GitHubAutomationEvent[];

/** Fails to compile when `GITHUB_AUTOMATION_EVENTS` misses a GitHub event of the document. */
const GITHUB_AUTOMATION_EVENTS_COMPLETE: Exclude<
  GitHubAutomationEvent,
  (typeof GITHUB_AUTOMATION_EVENTS)[number]
> extends never
  ? true
  : false = true;
void GITHUB_AUTOMATION_EVENTS_COMPLETE;

/** Fails to compile when `AUTOMATION_EVENTS` misses an event of the document. */
const AUTOMATION_EVENTS_COMPLETE: Exclude<
  AutomationEvent,
  (typeof AUTOMATION_EVENTS)[number]
> extends never
  ? true
  : false = true;
void AUTOMATION_EVENTS_COMPLETE;

/** Whether `value` names an automation event. */
export function isAutomationEvent(value: string): value is AutomationEvent {
  return (AUTOMATION_EVENTS as readonly string[]).includes(value);
}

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
