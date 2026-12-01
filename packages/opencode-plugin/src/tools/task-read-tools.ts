import type { Info as ToolInfo } from "@opencode/plugin/promise/tool";
import type { CurrentExecutionInfo } from "./_shared/current-execution";
import { createScarnGetTaskTool } from "./scarn-get-task";
import { createScarnGetTaskTranscriptTool } from "./scarn-get-task-transcript";

/**
 * The tools a Chat uses to read other Tasks in its project: only on a Chat's
 * run (one with a `conversationId`) that can reach the API. Pipeline steps
 * never get them.
 */
export function createTaskReadTools(
  directory: string,
  info: CurrentExecutionInfo | null,
): ToolInfo[] {
  if (info === null || info.conversationId === null || info.api === null) {
    return [];
  }
  return [
    createScarnGetTaskTool(directory),
    createScarnGetTaskTranscriptTool(directory),
  ];
}
