/**
 * Saves a Task's agent session, when it yields or (`savesSession`) completes,
 * so the run that answers or follows up can restore it: exports the OpenCode session, masks secrets in it like any other log
 * output, and uploads it to the presigned URL the API mints. Resolves the
 * object key and the uploaded size, which the yield reports so the API can
 * meter it. Best-effort: a failure is logged and resolves null, and the Task
 * yields or completes without a session (the next run then starts a fresh
 * session from the transcript).
 */
import { toOpencodeServerHandle } from "../../../runtime/runtime-service/infra/opencode-server-contract";
import type { MonitorAgentContext } from "./process-project-work-monitor-agent";
import type {
  OpencodeServerHandle,
  ProcessProjectWorkDeps,
  ProjectWorkLogger,
  StartedClaimedTask,
} from "../contracts/process-project-work-types";

const SESSION_CONTENT_TYPE = "application/json";

export type SavedAgentSession = { objectKey: string; sizeBytes: number };

export async function saveAgentSession(input: {
  deps: ProcessProjectWorkDeps;
  startedTask: StartedClaimedTask;
  server: OpencodeServerHandle;
  agentSessionId: string;
  mask(text: string): string;
  logger: ProjectWorkLogger;
  fetchImpl?: typeof fetch | undefined;
}): Promise<SavedAgentSession | null> {
  const { deps, startedTask, logger } = input;
  const exportSession = deps.agentRunner.exportSession?.bind(deps.agentRunner);
  if (!exportSession) return null;
  if (startedTask.isCancelled?.()) {
    logger.log(
      "worker",
      "Task run was cancelled; skipping the agent session export",
      { taskRunId: startedTask.taskRunId },
    );
    return null;
  }
  try {
    const exported = await exportSession({
      server: input.server,
      sessionId: input.agentSessionId,
    });
    const masked = input.mask(JSON.stringify(exported));
    JSON.parse(masked);
    const body = new TextEncoder().encode(masked);

    const { uploadUrl, objectKey } =
      await deps.workerClient.createSessionUploadUrl({
        taskRunId: startedTask.taskRunId,
        claimToken: startedTask.claimToken,
        sizeBytes: body.byteLength,
      });
    const response = await (input.fetchImpl ?? fetch)(uploadUrl, {
      method: "PUT",
      body,
      headers: { "content-type": SESSION_CONTENT_TYPE },
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(
        `upload failed (${String(response.status)} ${response.statusText}): ${text}`,
      );
    }
    logger.log("worker", "Saved the agent session", {
      taskRunId: startedTask.taskRunId,
      sizeBytes: body.byteLength,
    });
    return { objectKey, sizeBytes: body.byteLength };
  } catch (error) {
    logger.error(
      "worker",
      "Could not save the agent session; going on without it",
      {
        taskRunId: startedTask.taskRunId,
        error: error instanceof Error ? error.message : String(error),
      },
    );
    return null;
  }
}

/** The session fields a completion reports; empty when nothing was saved. */
export type CompletedSessionFields = {
  sessionObjectKey?: string;
  sessionSizeBytes?: number;
};

/**
 * Saves the agent session before a completion when the Task asks for it
 * (`startedTask.savesSession`), as {@link saveAgentSession} does, and
 * resolves the fields `completeTaskRun` reports.
 */
export async function saveSessionOnComplete(
  input: Parameters<typeof saveAgentSession>[0],
): Promise<CompletedSessionFields> {
  if (!input.startedTask.savesSession) return {};
  const saved = await saveAgentSession(input);
  return saved
    ? { sessionObjectKey: saved.objectKey, sessionSizeBytes: saved.sizeBytes }
    : {};
}

/**
 * {@link saveSessionOnComplete} for the run the monitor watches; saves
 * nothing for a run without an agent.
 */
export async function saveMonitoredSession(
  deps: ProcessProjectWorkDeps,
  startedTask: StartedClaimedTask,
  agentContext: MonitorAgentContext,
  options: { mask(text: string): string; logger: ProjectWorkLogger },
): Promise<CompletedSessionFields> {
  if (agentContext.mode !== "agent") return {};
  return await saveSessionOnComplete({
    deps,
    startedTask,
    server: toOpencodeServerHandle(
      agentContext.agent,
      startedTask.environment.workspaceFolder,
    ),
    agentSessionId: agentContext.agentSessionId,
    ...options,
  });
}
