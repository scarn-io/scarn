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
import { buildRequestAccessPromptLines } from "./task-run-worker-context-grant-requests";
import { holdsRepoWrite } from "@scarn/core/tasks/task/domain/grants";

export const CURRENT_EXECUTION_INFO_RELATIVE_PATH =
  ".scarn/current-execution/execution.json";

/**
 * A fresh chat session's context: its head (who the agent is, the stored
 * prompt, the chat's instruction lines), a designer chat's project catalog,
 * the `scarn-request-access` line while it may ask for the repo grant it
 * lacks, then the conversation so far.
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
    ...buildRequestAccessPromptLines(
      input.chat.grantRequests && !holdsRepoWrite(input.chat.grants),
    ),
    TASK_READ_PROMPT_LINE,
    "",
    ...buildChatPromptLines(input.continuation),
    `Current execution metadata file: \`${CURRENT_EXECUTION_INFO_RELATIVE_PATH}\``,
    "It contains the current task run id.",
  ].join("\n");
