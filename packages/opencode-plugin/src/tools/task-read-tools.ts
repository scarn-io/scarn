import type { Info as ToolInfo } from "@opencode/plugin/promise/tool";
import type { CurrentExecutionInfo } from "./_shared/current-execution";
import { createScarnGetTaskTool } from "./scarn-get-task";
import { createScarnGetTaskTranscriptTool } from "./scarn-get-task-transcript";

/**
 * The tools a run uses to read other Tasks in its project: on every run that
 * can reach the API, chat or pipeline step alike.
 */
export function createTaskReadTools(
  directory: string,
  info: CurrentExecutionInfo | null,
): ToolInfo[] {
  if (info === null || info.api === null) {
    return [];
  }
  return [
    createScarnGetTaskTool(directory),
    createScarnGetTaskTranscriptTool(directory),
  ];
}
