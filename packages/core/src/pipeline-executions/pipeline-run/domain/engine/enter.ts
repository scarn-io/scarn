/**
 * Entering a node: creating its visit, checking `maxRuns`, queueing a step's
 * Task, opening a wait (asking its question for a `reply` wait), or finishing
 * a lane or the run at a terminal node. A succeed node's args are the run's
 * output: when the document declares an `outputSchema`, args that don't fit
 * it (or couldn't be resolved) fail the visit with `PIPELINE_RUN_OUTPUT_INVALID`.
 * A keyed step's `conversation.key` is resolved against the run's input and
 * the visit's own input; anything but a non-empty string fails the visit with
 * `PIPELINE_RUN_CONVERSATION_KEY_INVALID`.
 */
import type { JsonObject, StepNode } from "@scarn/shared-core/pipelines";
import { resolveArg, validateRunOutput } from "@scarn/shared-core/pipelines";
import { baseBranchFor } from "./chain";
import { handleError, finishRun } from "./failure";
import { endPath, laneFinished } from "./lanes";
import { buildQuestionBody } from "./questions";
import { emit, nodeOf, type EngineContext } from "./state";
import { ENGINE_ERRORS, type Visit } from "./types";
import {
  type Routing,
  type RoutingNote,
  type EngineError,
  type VisitTransition,
} from "../../contracts/pipeline-run-routing";

export interface Entry {
  nodeId: string;
  input: JsonObject;
  laneId: string | null;
  fromVisitId: string | null;
  fromLaneGroupId: string | null;
  transition: VisitTransition;
  routing?: Routing | null;
  createdByUserId?: string | null;
  previousTaskId?: string | null;
  message?: string | null;
  /** Set when the args couldn't be resolved: the visit is created and fails with this error. */
  argsError?: EngineError;
}

function maxRunsExceeded(
  ctx: EngineContext,
  entry: Entry,
  maxRuns: number | undefined,
): boolean {
  if (maxRuns === undefined) {
    return false;
  }
  const runs = ctx.visits.filter(
    (visit) =>
      visit.nodeId === entry.nodeId &&
      visit.laneId === entry.laneId &&
      visit.status !== "superseded",
  ).length;
  return runs >= maxRuns;
}

/** Why a succeed node's args don't fit the document's `outputSchema`, or null when they do (or it declares none). */
function invalidOutput(
  ctx: EngineContext,
  output: JsonObject,
): EngineError | null {
  const { outputSchema } = ctx.document;
  if (outputSchema === undefined) {
    return null;
  }
  const problems = validateRunOutput(output, outputSchema);
  if (problems.length === 0) {
    return null;
  }
  return {
    name: ENGINE_ERRORS.outputInvalid,
    message: `The output doesn't fit the pipeline's outputSchema: ${problems.map((problem) => problem.message).join("; ")}`,
    cause: {
      problems: problems.map(({ name, message }) => ({ name, message })),
    },
  };
}

/** A step's resolved conversation key: null when it names none. */
type KeyOutcome =
  { ok: true; key: string | null } | { ok: false; error: EngineError };

function resolveConversationKey(
  ctx: EngineContext,
  node: StepNode,
  input: JsonObject,
): KeyOutcome {
  if (node.conversation === undefined) {
    return { ok: true, key: ctx.run.conversationKey ?? null };
  }
  const invalid = (message: string): KeyOutcome => ({
    ok: false,
    error: { name: ENGINE_ERRORS.conversationKeyInvalid, message },
  });
  let resolved;
  try {
    resolved = resolveArg(node.conversation.key, {
      run: { input: ctx.runInput },
      input,
    });
  } catch (error) {
    return invalid(
      `The step's conversation key couldn't be resolved: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (typeof resolved !== "string" || resolved.trim() === "") {
    return invalid(
      `The step's conversation key must resolve to a non-empty string; it resolved to ${resolved === undefined ? "nothing" : JSON.stringify(resolved)}`,
    );
  }
  return { ok: true, key: resolved };
}

function isVisitOpenKind(kind: Visit["nodeKind"]): boolean {
  return kind === "step" || kind === "wait";
}

export function withNotes(
  routing: Routing | null | undefined,
  notes: RoutingNote[],
): Routing | null {
  if (notes.length === 0) {
    return routing ?? null;
  }
  return { ...(routing ?? {}), notes: [...(routing?.notes ?? []), ...notes] };
}

export function queueTask(
  ctx: EngineContext,
  visit: Visit,
  node: StepNode,
  options: {
    previousTaskId: string | null;
    baseBranch: string | null;
    message?: string | null;
    conversationKey?: string | null;
  },
): void {
  emit(ctx, {
    type: "queueTask",
    task: {
      id: ctx.options.newId(),
      taskId: visit.taskId ?? ctx.options.newId(),
      visitId: visit.id,
      stepKey: node.step,
      input: visit.input,
      previousTaskId: options.previousTaskId,
      baseBranch: options.baseBranch,
      executionTimeoutSeconds: node.timeoutSeconds ?? null,
      heartbeatSeconds: node.heartbeatSeconds ?? null,
      message: options.message ?? null,
      conversationKey: options.conversationKey ?? null,
    },
  });
}

/** Creates the visit for `entry` and does whatever entering its node means. */
export function enterNode(ctx: EngineContext, entry: Entry): Visit {
  const node = nodeOf(ctx, entry.nodeId);
  const { now } = ctx.options;
  const overLimit =
    (node.kind === "step" || node.kind === "wait") &&
    maxRunsExceeded(ctx, entry, node.maxRuns);
  const branch =
    node.kind === "step" && !overLimit
      ? baseBranchFor(ctx, entry)
      : { branch: null, notes: [] };
  const question =
    node.kind === "wait" &&
    node.for === "reply" &&
    !overLimit &&
    entry.argsError === undefined
      ? buildQuestionBody(entry.input["questions"])
      : null;
  const terminalError: EngineError | null =
    node.kind === "fail"
      ? {
          name: node.error ?? ENGINE_ERRORS.failed,
          message: node.cause ?? `Reached fail node "${entry.nodeId}"`,
        }
      : null;
  const visit: Visit = {
    id: ctx.options.newId(),
    attemptNumber: ctx.run.attemptNumber,
    supersededInAttempt: null,
    statusBeforeSuperseded: null,
    nodeId: entry.nodeId,
    nodeKind: node.kind,
    laneId: entry.laneId,
    fromVisitId: entry.fromVisitId,
    fromLaneGroupId: entry.fromLaneGroupId,
    transition: entry.transition,
    routing: withNotes(entry.routing, [
      ...branch.notes,
      ...(question?.notes ?? []),
    ]),
    status:
      node.kind === "wait"
        ? "waiting"
        : node.kind === "succeed"
          ? "succeeded"
          : node.kind === "fail"
            ? "failed"
            : "active",
    input: entry.input,
    taskId: null,
    resultTaskId: null,
    result: null,
    error: terminalError,
    createdByUserId: entry.createdByUserId ?? null,
    resolvedByUserId: null,
    resolvedAt: null,
    createdAt: now,
    completedAt: node.kind === "succeed" || node.kind === "fail" ? now : null,
    conversationId: null,
  };
  emit(ctx, { type: "createVisit", visit });
  if (entry.argsError !== undefined && isVisitOpenKind(node.kind)) {
    handleError(ctx, visit, entry.argsError);
    return visit;
  }
  if ((node.kind === "step" || node.kind === "wait") && overLimit) {
    handleError(ctx, visit, {
      name: ENGINE_ERRORS.maxRunsExceeded,
      message: `"${entry.nodeId}" has already run ${String(node.maxRuns)} times`,
    });
    return visit;
  }
  if (question !== null) {
    emit(ctx, {
      type: "askQuestion",
      questionId: ctx.options.newId(),
      commentId: ctx.options.newId(),
      visitId: visit.id,
      body: question.body,
    });
    return visit;
  }
  if (node.kind === "step") {
    const key = resolveConversationKey(ctx, node, entry.input);
    if (!key.ok) {
      handleError(ctx, visit, key.error);
      return visit;
    }
    queueTask(ctx, visit, node, {
      previousTaskId: entry.previousTaskId ?? null,
      baseBranch: branch.branch,
      message: entry.message ?? null,
      conversationKey: key.key,
    });
    return visit;
  }
  if (node.kind === "succeed") {
    const outputError =
      entry.argsError === undefined
        ? invalidOutput(ctx, entry.input)
        : { ...entry.argsError, name: ENGINE_ERRORS.outputInvalid };
    if (outputError !== null) {
      handleError(ctx, visit, outputError);
      return visit;
    }
    endPath(ctx, visit.laneId);
  }
  if (node.kind === "fail" && terminalError !== null) {
    if (visit.laneId === null) {
      finishRun(ctx, "failed", visit.nodeId, terminalError);
    } else {
      laneFinished(ctx, visit.laneId, "failed");
    }
  }
  return visit;
}
