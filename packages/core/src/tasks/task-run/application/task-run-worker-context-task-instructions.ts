import { assertNever } from "@scarn/core/lib/assert-never";
import type { TaskRunEntity } from "../domain/task-run-entity";

/** What the worker runs for `task`: an agent's prompt, a code step's entrypoint, or an MCP tool call. */
export const workerTaskInstructions = (task: TaskRunEntity) => {
  switch (task.kind) {
    case "agent":
      return { prompt: task.prompt, entrypointJson: null, toolCall: null };
    case "code":
      return {
        prompt: null,
        entrypointJson: task.entrypointJson,
        toolCall: null,
      };
    case "mcp_tool":
      return {
        prompt: null,
        entrypointJson: null,
        toolCall: task.toolCallJson,
      };
    default:
      return assertNever(task);
  }
};
