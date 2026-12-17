/**
 * What the monitor does when an agent's turn ends without findings.
 *
 * A Task without turns (default mode) ends when its agent ends its turn: a
 * step with a result schema owes findings by then, and any other Task ends
 * with its final message. A Task with turns hands each turn over to a person
 * until its agent calls `scarn-finish-task`, which writes
 * {@link buildFinishTaskPath}. In order:
 *
 * 1. a Task with turns and no result schema that has the finish marker ends,
 *    even if a later step of the turn failed;
 * 2. a turn that failed (e.g. the provider rejected the request) fails the
 *    Task with its error;
 * 3. with turns left and a non-empty final message, or a grant request the
 *    agent recorded with `scarn-request-access`, the turn is handed over; so
 *    is a default-mode Task without a result schema that may ask for grants
 *    and recorded a request (the server records it and completes the run, so
 *    the hand-over commits and collects artifacts as an end does);
 * 4. with no turns left, the agent gets one more message saying so, and the
 *    decision waits for that turn to end;
 * 5. otherwise a Task with no result schema ends, and a step with a schema
 *    takes the missing-findings path.
 *
 * Ending completes the Task with `{ summary }`, the agent's final message,
 * and saves the agent session first when the Task keeps it
 * (`saveSessionOnComplete`), for a follow-up to restore.
 */
import { endOfRunBranchFields } from "./decide-pushed-chat-branch";
import { TASK_AGENT } from "@scarn/opencode-plugin";
import { access, rm } from "node:fs/promises";
import path from "node:path";
import { buildGrantRequestPath } from "@scarn/sdk/contracts/grant-request";
import { readWorkItemChanges } from "@scarn/sdk/contracts/work-item-changes";
import type { AnyJsonValue } from "../../../common/contracts/json";
import type {
  OpencodeServerHandle,
  ProcessProjectWorkDeps,
  ProjectWorkLogger,
  StartedClaimedTask,
} from "../contracts/process-project-work-types";
import type { CommitAndPushWorkBranchResult } from "../contracts/launched-runtime";
import { tryReadCurrentExecutionInfo } from "./process-project-work-findings";
import { handOverAgentTask } from "./process-project-work-yield";
import {
  saveSessionOnComplete,
  type CompletedSessionFields,
} from "./save-agent-session";

const FINISH_TASK_RELATIVE_PATH = ".scarn/finish-task.json";

export const FINDINGS_LAST_TURN_PROMPT =
  "You can't hand the conversation back again in this step. Submit your findings with what's settled, and list what's still open.";

export const FINISH_LAST_TURN_PROMPT =
  "This is the last turn. Call `scarn-finish-task` now.";

export function buildFinishTaskPath(workspacePath: string): string {
  return path.join(workspacePath, FINISH_TASK_RELATIVE_PATH);
}

async function hasFinishTaskMarker(workspacePath: string): Promise<boolean> {
  try {
    await access(buildFinishTaskPath(workspacePath));
    return true;
  } catch {
    return false;
  }
}

async function hasGrantRequest(workspacePath: string): Promise<boolean> {
  try {
    await access(buildGrantRequestPath(workspacePath));
    return true;
  } catch {
    return false;
  }
}

/**
 * `lastTurnPrompted` is set once the no-turns-left message is sent;
 * `graceWaitedMs` is the poll sleep time since, which the monitor adds to
 * after every `continue`.
 */
export type TurnEndState = {
  lastTurnPrompted: boolean;
  graceWaitedMs: number;
};

export type TurnEndAction =
  | { kind: "hand-over"; message: string; endsRun?: true }
  | { kind: "end"; summary: string }
  | { kind: "continue" }
  | { kind: "missing-findings" }
  | { kind: "failed"; error: string };

type TurnEndInput = {
  deps: ProcessProjectWorkDeps;
  startedTask: StartedClaimedTask;
  server: OpencodeServerHandle;
  agentSessionId: string;
  state: TurnEndState;
  graceMs: number;
  mask: (text: string) => string;
  logger: ProjectWorkLogger;
};

type BeforeComplete = (ctx: {
  findingsJson: AnyJsonValue;
}) => Promise<CommitAndPushWorkBranchResult | undefined>;

export async function decideTurnEnd(
  input: TurnEndInput,
): Promise<TurnEndAction> {
  const { deps, startedTask, state, logger } = input;
  const { workspacePath } = startedTask.environment;
  const info = await tryReadCurrentExecutionInfo(workspacePath);
  const endsWithSummary = info !== null && info.resultSchemaJson === null;
  const turnsRemaining = info?.turnsRemaining ?? null;
  const lastTurn = (await deps.agentRunner.readLastTurn?.({
    server: input.server,
    sessionId: input.agentSessionId,
  })) ?? { text: "" };
  const finalMessage = input.mask(lastTurn.text);

  if (
    endsWithSummary &&
    turnsRemaining !== null &&
    (await hasFinishTaskMarker(workspacePath))
  ) {
    return { kind: "end", summary: finalMessage };
  }

  if (lastTurn.error !== undefined) {
    return { kind: "failed", error: input.mask(lastTurn.error) };
  }

  if (state.lastTurnPrompted) {
    if (state.graceWaitedMs < input.graceMs) return { kind: "continue" };
    return endsWithSummary
      ? { kind: "end", summary: finalMessage }
      : { kind: "missing-findings" };
  }

  if (
    turnsRemaining !== null &&
    turnsRemaining > 0 &&
    (finalMessage !== "" || (await hasGrantRequest(workspacePath)))
  ) {
    return { kind: "hand-over", message: finalMessage };
  }

  if (turnsRemaining === 0) {
    logger.log(
      "worker",
      "Agent ended its turn with no turns left; telling it so",
      { taskRunId: startedTask.taskRunId, endsWithSummary },
    );
    await deps.agentRunner.sendRetryPrompt({
      server: input.server,
      sessionId: input.agentSessionId,
      promptText: endsWithSummary
        ? FINISH_LAST_TURN_PROMPT
        : FINDINGS_LAST_TURN_PROMPT,
      agent: TASK_AGENT,
    });
    state.lastTurnPrompted = true;
    state.graceWaitedMs = 0;
    return { kind: "continue" };
  }

  if (
    turnsRemaining === null &&
    endsWithSummary &&
    info.grantRequests === true &&
    (await hasGrantRequest(workspacePath))
  ) {
    return { kind: "hand-over", message: finalMessage, endsRun: true };
  }

  return endsWithSummary
    ? { kind: "end", summary: finalMessage }
    : { kind: "missing-findings" };
}

/**
 * Completes a Task that has no result schema with `{ summary }`. `onBeforeComplete` is the
 * monitor's commit-and-push and artifact collection, as for findings.
 */
export async function completeTaskWithSummary(input: {
  deps: ProcessProjectWorkDeps;
  startedTask: StartedClaimedTask;
  summary: string;
  onBeforeComplete: BeforeComplete;
  saveSession?: (() => Promise<CompletedSessionFields>) | undefined;
}): Promise<void> {
  const { deps, startedTask } = input;
  const resultJson = { summary: input.summary };
  const beforeComplete = await input.onBeforeComplete({
    findingsJson: resultJson,
  });
  const session = (await input.saveSession?.()) ?? {};

  await deps.workerClient.completeTaskRun({
    taskRunId: startedTask.taskRunId,
    claimToken: startedTask.claimToken,
    resultJson,
    errorJson: null,
    ...(await endOfRunBranchFields(
      startedTask.environment,
      beforeComplete?.pushed === false,
    )),
    sessionRestored: startedTask.sessionRestored ?? null,
    ...session,
    workItemChanges: await readWorkItemChanges(
      startedTask.environment.workspacePath,
    ),
  });

  await rm(buildFinishTaskPath(startedTask.environment.workspacePath), {
    force: true,
  });
}

/**
 * Decides what an ended turn means ({@link decideTurnEnd}) and carries out a
 * hand-over or an end. `yielded` and `ended` mean the Task has left
 * `running`; the other outcomes are for the monitor to act on.
 */
export async function runTurnEnd(
  input: TurnEndInput & {
    logStream: { flush(): Promise<void>; mask(text: string): string };
    onBeforeComplete: BeforeComplete;
  },
): Promise<"yielded" | "ended" | "continue" | "missing-findings"> {
  const action = await decideTurnEnd(input);
  if (action.kind === "failed") {
    throw new Error(`Agent turn failed: ${action.error}`);
  }
  if (action.kind === "hand-over") {
    await handOverAgentTask({
      deps: input.deps,
      startedTask: input.startedTask,
      server: input.server,
      agentSessionId: input.agentSessionId,
      message: action.message,
      logStream: input.logStream,
      logger: input.logger,
      commitAndPush: action.endsRun
        ? () =>
            input.onBeforeComplete({
              findingsJson: { summary: action.message },
            })
        : undefined,
    });
    return "yielded";
  }
  if (action.kind === "end") {
    await completeTaskWithSummary({
      deps: input.deps,
      startedTask: input.startedTask,
      summary: action.summary,
      onBeforeComplete: input.onBeforeComplete,
      saveSession: () =>
        saveSessionOnComplete({
          deps: input.deps,
          startedTask: input.startedTask,
          server: input.server,
          agentSessionId: input.agentSessionId,
          mask: input.mask,
          logger: input.logger,
        }),
    });
    input.logger.log("worker", "Agent ended the Task", {
      taskRunId: input.startedTask.taskRunId,
    });
    return "ended";
  }
  return action.kind;
}
