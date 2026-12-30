/** Automation scopes and events, and predicates over them. */
export const AUTOMATION_SCOPES = ["workItem", "project"] as const;

/** Events of a work-item automation: about its own work item and its child work items. */
export const WORK_ITEM_AUTOMATION_EVENTS = [
  "self.attached",
  "child.created",
  "child.ready",
  "child.closed",
] as const;

/** GitHub webhook events supported by project automations. */
export const GITHUB_AUTOMATION_EVENTS = [
  "integrations.github.issues",
  "integrations.github.issue_comment",
  "integrations.github.pull_request",
  "integrations.github.workflow_run",
  "integrations.github.check_suite",
  "integrations.github.check_run",
] as const;

/**
 * Events of a project automation: about any top-level work item in the
 * project, schedules and integration events, which are about no work item.
 */
export const PROJECT_AUTOMATION_EVENTS = [
  "workItem.created",
  "workItem.ready",
  "workItem.label.added",
  "schedule",
  "integrations.slack.mention",
  ...GITHUB_AUTOMATION_EVENTS,
] as const;

export const AUTOMATION_EVENTS = [
  ...WORK_ITEM_AUTOMATION_EVENTS,
  ...PROJECT_AUTOMATION_EVENTS,
] as const;

/** Events about a work item, excluding schedules and integration events. */
export const WORK_ITEM_EVENTS = [
  ...WORK_ITEM_AUTOMATION_EVENTS,
  "workItem.created",
  "workItem.ready",
  "workItem.label.added",
] as const satisfies readonly AutomationEvent[];

/** Which work item a started Task or pipeline run is for. */
export const AUTOMATION_SUBJECTS = ["workItem", "child"] as const;

export type AutomationScope = (typeof AUTOMATION_SCOPES)[number];
export type WorkItemAutomationEvent =
  (typeof WORK_ITEM_AUTOMATION_EVENTS)[number];
export type ProjectAutomationEvent = (typeof PROJECT_AUTOMATION_EVENTS)[number];
export type GitHubAutomationEvent = (typeof GITHUB_AUTOMATION_EVENTS)[number];
export type AutomationEvent = (typeof AUTOMATION_EVENTS)[number];
export type WorkItemEvent = (typeof WORK_ITEM_EVENTS)[number];
export type AutomationSubject = (typeof AUTOMATION_SUBJECTS)[number];

/** The scope whose automations react to `event`. */
export function scopeOfEvent(event: AutomationEvent): AutomationScope {
  return (WORK_ITEM_AUTOMATION_EVENTS as readonly string[]).includes(event)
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
  return event !== "schedule" && !event.startsWith("integrations.");
}
