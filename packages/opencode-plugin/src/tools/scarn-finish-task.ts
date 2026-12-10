import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Info as ToolInfo } from "@opencode/plugin/promise/tool";
import { loadCurrentExecutionInfo } from "./_shared/current-execution";
import { resolveWorktree } from "./_shared/resolve-worktree";

export const SCARN_FINISH_TASK_TOOL = "scarn-finish-task";

export const FINISH_TASK_RELATIVE_PATH = ".scarn/finish-task.json";

export const FINISH_TASK_REFUSED_MESSAGE =
  "This step ends with findings; call `scarn-submit-step-findings`.";

export const FINISH_TASK_ACCEPTED_MESSAGE =
  "End your turn now with your closing message.";

/**
 * Records that the agent wants to finish a Task that takes turns, by writing
 * {@link FINISH_TASK_RELATIVE_PATH}. The closing message is the agent's final
 * message, which the worker reads once the turn ends. Refuses (without
 * writing anything) when the step has a result schema, since such a step
 * ends with findings instead.
 */
export async function finishTask(directory: string): Promise<string> {
  const worktree = await resolveWorktree(directory);
  const { resultSchemaJson } = await loadCurrentExecutionInfo(worktree);
  if (resultSchemaJson !== null) {
    return FINISH_TASK_REFUSED_MESSAGE;
  }

  const filePath = path.join(worktree, FINISH_TASK_RELATIVE_PATH);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(
    filePath,
    `${JSON.stringify({ finishedAt: new Date().toISOString() }, null, 2)}\n`,
    "utf8",
  );
  return FINISH_TASK_ACCEPTED_MESSAGE;
}

/**
 * The `scarn-finish-task` tool, bound to the plugin's directory. Registered
 * only for a Task that takes turns: any other Task ends when its agent ends
 * its turn.
 */
export function createScarnFinishTaskTool(directory: string): ToolInfo {
  return {
    name: SCARN_FINISH_TASK_TOOL,
    description:
      "Finish this Task once it has reached its goal. Call this, then end your turn with a closing message. A step with findings ends with scarn-submit-step-findings instead.",
    input: { type: "object", properties: {} },
    options: { codemode: false },
    execute: async () => ({ content: await finishTask(directory) }),
  };
}
