/**
 * Prompt lines telling a run about the Scarn tools it has: its work item's
 * tools, a findings step's completion tools, and the Task read tools every
 * run gets (decision 12 of `docs/plans/explicit-chats.md`), and the files
 * tools its files grants allow.
 */
import { filesPrompt } from "@scarn/sdk/steps/files-features";
import { isFilesResourceGrant } from "@scarn/core/tasks/task/domain/grants";
import { type Grant } from "@scarn/core/tasks/task/contracts/grants";

/** Only for a Task on a work item; a chat (no work item) gets no such line. */
export function workItemPromptLine(workItemId: string): string {
  return `Your work item is ${workItemId}. Read it, with its comments, using \`scarn-get-work-item\` before you change it; leave out \`workItemId\` to read your own. Changes are recorded as you call the tools and applied when your run ends successfully.`;
}

/** For a step that submits findings (not a conversation step). */
export const STEP_FINDINGS_PROMPT_LINES: readonly string[] = [
  "It contains the current task run id, work item id and the findings result schema.",
  "If this step declares artifact fields, submit each file with `scarn-submit-artifact` before submitting findings.",
  "Before ending the task, call the Scarn completion tool `scarn-submit-step-findings`.",
  "Pass only `findingsJson`.",
  "The tool will load the current execution metadata file and validate the findings against the stored schema.",
];

/** For every run, chat or step. */
export const TASK_READ_PROMPT_LINE =
  "To read another Task in this project by its id, use `scarn-get-task` (its status, runs and messages) and `scarn-get-task-transcript` (writes each run's agent transcript to a file you can search and read).";

/**
 * The "Project files" section for a Task's files grants, ending with a blank
 * line; empty when it holds none.
 */
export function buildFilesPromptLines(grants: readonly Grant[]): string[] {
  const section = filesPrompt(grants.filter(isFilesResourceGrant));
  return section === null ? [] : [section, ""];
}
