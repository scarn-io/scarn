import type { PipelineDocument } from "@scarn/sdk/contracts/pipeline-document";
import { baseBranchFor } from "./chain";
import { queueTask } from "./enter";
import { createContext, isVisitOpen, nodeOf, visitById } from "./state";
import type { DecideOptions, QueuedTask, RunState } from "./types";

/**
 * The Task a held visit (a keyed step visit waiting for its conversation's
 * turn) queues when the turn passes to it, as entering its step would have:
 * its input, the nearest upstream work branch and the node's limits. The
 * visit already names its conversation, so no key is resolved again.
 */
export function queuedTaskForHeldVisit(
  document: PipelineDocument,
  state: RunState,
  visitId: string,
  options: DecideOptions,
): QueuedTask {
  const ctx = createContext(document, state, options);
  const visit = visitById(ctx, visitId);
  const node = nodeOf(ctx, visit.nodeId);
  if (node.kind !== "step" || !isVisitOpen(visit) || visit.taskId !== null) {
    throw new Error(`visit ${visitId} is not a held step visit`);
  }
  queueTask(ctx, visit, node, {
    previousTaskId: null,
    baseBranch: baseBranchFor(ctx, visit).branch,
  });
  const command = ctx.commands.at(-1);
  if (command?.type !== "queueTask") {
    throw new Error(`visit ${visitId} queued no Task`);
  }
  return command.task;
}
