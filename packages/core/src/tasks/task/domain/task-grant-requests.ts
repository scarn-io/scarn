import type { TaskKind } from "@scarn/core/tasks/task-run/contracts/task-run-terms";

/** What a new Task is, as far as whether its agent may ask for grants. */
export type GrantRequestsSubject = {
  kind: TaskKind;
  workItemId: string | null;
  /** null for a prompt Task. */
  stepDefinitionId: string | null;
  /** Whether the Task's step definition declares `grantRequests`. */
  stepGrantRequests?: boolean | undefined;
  startedByUserId: string | null;
  startedByAutomationId: string | null;
  startedByScheduleId: string | null;
  /** The Task's `maxTurns`: null in default mode, which can't pause. */
  maxTurns: number | null;
  /** A chat Task (it has a chat config), and whether it's a designer chat. */
  chat?: { designer: boolean } | null | undefined;
};

/**
 * Whether a new Task's agent may ask a person for more grants:
 *
 * - An `agent` Task with turns on a work item, started by a person (no
 *   automation or schedule), that is a prompt Task or whose step declares
 *   `grantRequests`. A request pauses the Task, so a default-mode Task
 *   (`maxTurns` null, every prompt Task today) never may, nor may code and
 *   MCP tool Tasks.
 * - A chat (not a designer chat), for the repo grant only
 *   (`requestedGrantRefusals`; decision 10 of
 *   `docs/plans/github-app-repo-access.md`). It can't pause: its request
 *   ends the turn and an approval starts the follow-up (decision 11).
 *
 * The work item's platform doesn't matter here: a change to an item synced
 * from another tracker is refused when it applies (`validateWorkItemChanges`).
 */
export const taskMayRequestGrants = (subject: GrantRequestsSubject): boolean =>
  subject.kind === "agent" &&
  subject.startedByAutomationId === null &&
  subject.startedByScheduleId === null &&
  (subject.chat != null
    ? !subject.chat.designer
    : subject.workItemId !== null &&
      subject.startedByUserId !== null &&
      subject.maxTurns !== null &&
      (subject.stepDefinitionId === null ||
        subject.stepGrantRequests === true));
