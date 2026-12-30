/**
 * What a chat run is told on top of its stored prompt: the chat instruction
 * that replaces the owning-work-item line, and the current-turn preamble
 * sent into a restored session every turn (decision 8 in
 * `docs/plans/repo-conversations.md`; git lines per decision 4 of
 * `docs/plans/explicit-chats.md`). Instructions only; nothing here changes
 * which tools the agent has.
 */

import { workItemPrompt } from "@scarn/sdk/steps/work-item-features";
import {
  holdsRepoWrite,
  isWorkItemGrant,
} from "@scarn/core/tasks/task/domain/grants";
import { type Grant } from "@scarn/core/tasks/task/contracts/grants";

export type ChatRepoContext = {
  taskRunId: string;
  gitUrl: string;
  /** The branch the run checks out (`chatCheckoutBranch`). */
  baseBranch: string | null;
  /** The chat config's `git.baseBranch`, possibly an unrendered template. */
  configuredBaseBranch: string | null;
  baseCommit: string | null;
  /**
   * The chat Task's grants: `chatTaskGrants` of its config, all on
   * `project`, and the repo grant when it may push.
   */
  grants: readonly Grant[];
  /** Whether the chat may ask for grants (`taskMayRequestGrants`). */
  grantRequests: boolean;
  /** A designer chat (its config's `features.designer`; ADR 0029). */
  designer: boolean;
};

/**
 * The branch a chat run checks out, as far as the server knows it: the
 * run's own `baseBranch` (the branch a follow-up continues, or the one its
 * turn pinned), else the chat config's `git.baseBranch` when it has no
 * `{{env.X}}` token. Null leaves the choice to the worker, which renders a
 * templated config branch, else uses the repo's configured or default
 * branch.
 */
export const chatCheckoutBranch = (
  runBaseBranch: string | null,
  configuredBaseBranch: string | null,
): string | null =>
  runBaseBranch ??
  (configuredBaseBranch !== null && !configuredBaseBranch.includes("{{")
    ? configuredBaseBranch
    : null);

const describeCheckout = (context: ChatRepoContext): string => {
  const branch =
    context.baseBranch ??
    (context.configuredBaseBranch === null
      ? "the repository's default branch"
      : "the chat's configured base branch");
  return context.baseCommit
    ? `${context.gitUrl}, branch ${branch}, commit ${context.baseCommit}`
    : `${context.gitUrl}, branch ${branch}, at the commit pinned when this conversation first ran`;
};

export const CHAT_PUSH_LINE =
  "To change code, create a feature branch, commit and push it. Never push the base branch. Name the branch in your answer.";

export const CHAT_ASK_TO_PUSH_LINE =
  "You can't push. If the change needs pushing, ask for access.";

/**
 * How the agent may change code (decision 4 of
 * `docs/plans/explicit-chats.md`): push a feature branch it names when the
 * chat holds the repo grant, else propose the change, and ask for access
 * when it must be pushed (decision 10 of
 * `docs/plans/github-app-repo-access.md`). Framing, so it holds under
 * custom `instructions` too.
 */
const gitLines = (context: ChatRepoContext): string[] => {
  if (holdsRepoWrite(context.grants)) {
    return [CHAT_PUSH_LINE];
  }
  return context.grantRequests
    ? [
        CHAT_ASK_TO_PUSH_LINE,
        "Otherwise propose changes instead: give any change as a patch or snippet in your answer.",
      ]
    : [
        "Changes you make here can't be pushed, so propose them instead: give any change as a patch or snippet in your answer.",
      ];
};

/**
 * What the agent may do with work items (decision 9 of
 * `docs/plans/explicit-chats.md`): nothing without grants, else a
 * `workItemPrompt` section per grant, worded as a step's.
 */
const workItemLines = (grants: readonly Grant[]): string[] => {
  const workItemGrants = grants.filter(isWorkItemGrant);
  return workItemGrants.length === 0
    ? ["Do not create, change or close work items."]
    : [
        "Work items: you may do only what these sections allow.",
        "",
        workItemGrants.map(workItemPrompt).join("\n\n"),
        "",
      ];
};

/** The chat instruction: grounded in the checked-out commit. */
export const buildRepoAskPromptLines = (context: ChatRepoContext): string[] => [
  `You are working in this repository: ${describeCheckout(context)}.`,
  ...workItemLines(context.grants),
  ...gitLines(context),
  "Cite files by their path at the checked-out commit, with line numbers where they help.",
  "When you have answered, end your turn: your final message is sent to the person, and you continue here when they reply.",
];

/**
 * A designer chat's instruction (ADR 0029): the repo is read-only context
 * and the deliverable is a draft pipeline, so nothing here asks for code
 * changes, patches or work item changes.
 */
export const buildDesignerPromptLines = (
  context: ChatRepoContext,
): string[] => [
  `You are reading this repository: ${describeCheckout(context)}.`,
  "Read it to design the pipeline; don't change its code or offer code changes, patches or snippets as your answer. What you deliver is a draft pipeline.",
  "Do not create, change or close work items.",
  "When you have replied, end your turn: your final message is sent to the person, and you continue here when they reply.",
];

/** The chat instruction for `context`: a designer chat's, else the repo-ask lines. */
export const buildChatInstructionLines = (
  context: ChatRepoContext,
): string[] =>
  context.designer
    ? buildDesignerPromptLines(context)
    : buildRepoAskPromptLines(context);

/** The opening line of a chat run's context. */
export const chatOpeningLine = (
  context: ChatRepoContext,
  projectId: string,
): string =>
  context.designer
    ? `You are designing a Scarn pipeline in the web builder for project ${projectId}.`
    : `You are answering questions in a Scarn repo conversation for project ${projectId}.`;

/**
 * The head of a fresh chat session's context: who the agent is, the run,
 * the stored prompt as its instructions, then the chat's instruction lines.
 */
export const buildChatHeadLines = (
  context: ChatRepoContext,
  input: { projectId: string; taskRunId: string; prompt: string },
): string[] => [
  chatOpeningLine(context, input.projectId),
  `Task run id: ${input.taskRunId}`,
  "",
  "Step instructions:",
  input.prompt,
  "",
  ...buildChatInstructionLines(context),
];

const FRESH_CHECKOUT_TEXT =
  "Your workspace is a fresh checkout of the branch and commit above; uncommitted or unpushed changes from earlier turns and any runtime state are not preserved.";

/**
 * The current-turn preamble for a restored chat session: the run, the
 * checked-out repo, branch and commit, the chat's rules, and that the
 * checkout is fresh. Ends with a blank line, so the turn's input follows it.
 */
export const buildChatTurnPreamble = (context: ChatRepoContext): string =>
  [
    `This is a new turn (task run ${context.taskRunId}).`,
    ...buildChatInstructionLines(context),
    FRESH_CHECKOUT_TEXT,
    "",
    "",
  ].join("\n");
