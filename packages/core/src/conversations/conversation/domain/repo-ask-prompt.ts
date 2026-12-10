/**
 * The built-in prompt of a chat Task, used when its chat config has no
 * `instructions`. The person's question is not in it: it reaches the agent
 * as the conversation's first message, so it is never sent twice. It
 * assumes nothing about pushing: the worker's run framing says whether the
 * agent may push a branch or should propose changes (decision 4 of
 * `docs/plans/explicit-chats.md`).
 */
export const REPO_ASK_PROMPT = [
  "Help the person with this project's repository: answer their questions and work on what they ask.",
  "Read the code to ground your answers, and explain what you find.",
].join(" ");
