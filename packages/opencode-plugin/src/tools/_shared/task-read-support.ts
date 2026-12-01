import {
  loadCurrentExecutionInfo,
  type CurrentExecutionApi,
} from "./current-execution";
import { resolveWorktree } from "./resolve-worktree";

export const NOT_A_CHAT_MESSAGE =
  "Only a Chat can read other Tasks, and this run is not a Chat.";

export const NO_TASK_READ_API_MESSAGE =
  "Tasks can't be read live in this run: the worker gave no API access.";

const TASK_ID_PATTERN = /^[A-Za-z0-9-]+$/;

export type TaskReadContext = {
  worktree: string;
  taskRunId: string;
  api: CurrentExecutionApi;
};

/**
 * Loads what a Task read needs: the workspace, the run and its API access,
 * or a refusal message when the run is not a Chat or has no API access.
 */
export async function loadTaskReadContext(
  directory: string,
): Promise<TaskReadContext | string> {
  const worktree = await resolveWorktree(directory);
  const info = await loadCurrentExecutionInfo(worktree);
  if (info.conversationId === null) {
    return NOT_A_CHAT_MESSAGE;
  }
  if (info.api === null) {
    return NO_TASK_READ_API_MESSAGE;
  }
  return { worktree, taskRunId: info.taskRunId, api: info.api };
}

/** A refusal for a `taskId` that isn't a Task id, or `null` when it is one. */
// eslint-disable-next-line local/no-unknown-parameter-type -- validates tool input
export function checkTaskId(taskId: unknown): string | null {
  return typeof taskId === "string" && TASK_ID_PATTERN.test(taskId)
    ? null
    : "Invalid input: `taskId` must be a Task id (letters, digits and dashes).";
}

export type TaskReadResult<T> =
  | { ok: true; value: T }
  | { ok: false; message: string };

/**
 * Posts one claim-authorized Task read and returns its parsed body, or a
 * readable message for a refusal or failure: never throws.
 */
export async function postTaskRead<T>(
  context: TaskReadContext,
  route: "task-reads" | "task-log-reads",
  body: Record<string, unknown>,
  fetchImpl: typeof fetch,
): Promise<TaskReadResult<T>> {
  const url = `${context.api.baseUrl.replace(/\/+$/, "")}/api/task-runs/${encodeURIComponent(context.taskRunId)}/${route}`;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ claimToken: context.api.claimToken, ...body }),
    });
  } catch (error) {
    return {
      ok: false,
      message: `Reading the Task failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const text = await response.text();
  if (!response.ok) {
    return { ok: false, message: taskReadFailureMessage(response.status, text) };
  }
  try {
    return { ok: true, value: JSON.parse(text) as T };
  } catch {
    return {
      ok: false,
      message: `Reading the Task failed: the API answered with something that isn't JSON: ${text}`,
    };
  }
}

function taskReadFailureMessage(status: number, text: string): string {
  const detail = errorDetail(text);
  const suffix = detail ? ` (${detail})` : "";
  if (status === 403) {
    return `Reading the Task was refused (HTTP 403): only a Chat may read Tasks, and whoever started it must be allowed to read executions${suffix}.`;
  }
  if (status === 404) {
    return `No such Task or run in this project (HTTP 404)${suffix}.`;
  }
  if (status === 409) {
    return `This run no longer holds its claim, so it can't read Tasks (HTTP 409)${suffix}.`;
  }
  return `Reading the Task failed (HTTP ${String(status)}): ${text}`;
}

function errorDetail(text: string): string | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const { detail, title } = parsed as Record<string, unknown>;
      if (typeof detail === "string" && detail.length > 0) return detail;
      if (typeof title === "string" && title.length > 0) return title;
    }
  } catch {
    return text.length > 0 ? text : null;
  }
  return null;
}
