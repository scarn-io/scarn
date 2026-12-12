import type { ConversationContinuation } from "./task-run-worker-context-conversation";
import { buildChatPromptLines } from "./task-run-worker-context-conversation";
import {
  buildChatHeadLines,
  type ChatRepoContext,
} from "./task-run-worker-context-repo-ask";
import {
  buildDesignerCatalogLines,
  type DesignerCatalog,
} from "./task-run-worker-context-designer-catalog";
import { TASK_READ_PROMPT_LINE } from "./task-run-worker-context-tool-lines";

export const CURRENT_EXECUTION_INFO_RELATIVE_PATH =
  ".scarn/current-execution/execution.json";

/**
 * A fresh chat session's context: its head (who the agent is, the stored
 * prompt, the chat's instruction lines), a designer chat's project catalog,
 * then the conversation so far.
 */
export const buildChatPromptText = (input: {
  prompt: string;
  projectId: string;
  taskRunId: string;
  chat: ChatRepoContext;
  continuation: ConversationContinuation;
  designerCatalog: DesignerCatalog | null;
}): string =>
  [
    ...buildChatHeadLines(input.chat, input),
    ...(input.designerCatalog
      ? ["", ...buildDesignerCatalogLines(input.designerCatalog), ""]
      : []),
    TASK_READ_PROMPT_LINE,
    "",
    ...buildChatPromptLines(input.continuation),
    `Current execution metadata file: \`${CURRENT_EXECUTION_INFO_RELATIVE_PATH}\``,
    "It contains the current task run id.",
  ].join("\n");
