import type {
  LaneContract,
  NodeVisitContract,
  PipelineExecutionContract,
  TaskRunContract,
} from "@scarn/api/frontend-contracts";
import type { Next } from "@scarn/shared-core/pipelines";
import { overruleAllowedByDocument, readVisitRouting } from "./overrule-routes";
import { deriveVisitDisplayStatus } from "./visit-status";

type RunRefs = Pick<
  PipelineExecutionContract,
  "runStatus" | "lanes" | "laneGroups"
>;

/** Why an action that starts the run's next attempt is disabled for now. */
export const RUN_NOT_FINISHED_REASON = "Available once the run finishes";

/** The same, for an action that a cancelled run allows too. */
export const RUN_NOT_SETTLED_REASON = `${RUN_NOT_FINISHED_REASON}, or cancel it first`;

/** Whether the run has ended, so it can start its next attempt. */
export function isSettledRun(execution: Pick<RunRefs, "runStatus">): boolean {
  return (
    execution.runStatus === "succeeded" ||
    execution.runStatus === "failed" ||
    execution.runStatus === "cancelled"
  );
}

/** Whether the visit's lane group failed, or its lane or one enclosing it was cancelled. */
function inClosedLane(
  execution: RunRefs,
  visit: Pick<NodeVisitContract, "laneId">,
): boolean {
  const laneOf = (laneId: string | null) =>
    execution.lanes.find((candidate) => candidate.id === laneId);
  const groupOf = (lane: LaneContract | undefined) =>
    execution.laneGroups.find(
      (candidate) => candidate.id === lane?.laneGroupId,
    );
  let lane = laneOf(visit.laneId);
  if (groupOf(lane)?.status === "failed") return true;
  while (lane) {
    if (lane.status === "cancelled") return true;
    lane = laneOf(groupOf(lane)?.parentLaneId ?? null);
  }
  return false;
}

/**
 * Whether a visit can be rerun now, mirroring the engine's own rerun checks
 * (`core`'s `pipeline-run/domain/engine/rerun.ts`): the run has settled, and
 * the visit is a step or wait visit that isn't superseded. A visit in a lane
 * also needs a run that wasn't cancelled, a lane group that didn't fail, and
 * no cancelled lane around it. The server stays the source of truth.
 */
export function canRerunVisit(
  execution: RunRefs,
  visit: NodeVisitContract | null,
): visit is NodeVisitContract {
  return (
    visit !== null &&
    isSettledRun(execution) &&
    (visit.nodeKind === "step" || visit.nodeKind === "wait") &&
    visit.status !== "superseded" &&
    (visit.laneId === null ||
      (execution.runStatus !== "cancelled" && !inClosedLane(execution, visit)))
  );
}

/**
 * Whether a person could overrule the routes a visit took now, mirroring the
 * engine's checks (`core`'s `pipeline-run/domain/engine/overrule.ts`): a
 * succeeded step visit that `canRerunVisit` allows, in a run that wasn't
 * cancelled, whose node's document allows some change
 * (`overruleAllowedByDocument`). The server stays the source of truth.
 */
export function canOverruleVisit(
  execution: RunRefs,
  visit: NodeVisitContract | null,
  next: Next | undefined,
): visit is NodeVisitContract {
  if (execution.runStatus === "cancelled") return false;
  if (!canRerunVisit(execution, visit)) return false;
  if (visit.nodeKind !== "step" || visit.status !== "succeeded") return false;
  const taken = readVisitRouting(visit.routing)?.taken;
  return taken != null && overruleAllowedByDocument(next, taken);
}

/**
 * Why an action has to wait when the run not having settled is all that stops
 * it, else `null`. `allows` is the action's guard; it is asked about the same
 * run as if it had finished, and as if it had been cancelled, which the reason
 * suggests only where it helps.
 */
export function unsettledRunReason(
  execution: RunRefs,
  allows: (run: RunRefs) => boolean,
): string | null {
  if (isSettledRun(execution)) return null;
  if (!allows({ ...execution, runStatus: "succeeded" })) return null;
  return allows({ ...execution, runStatus: "cancelled" })
    ? RUN_NOT_SETTLED_REASON
    : RUN_NOT_FINISHED_REASON;
}

/** The first visit of the run, which "Re-run all steps" reruns. */
export function startVisit(
  execution: Pick<PipelineExecutionContract, "visits">,
): NodeVisitContract | null {
  return (
    execution.visits.find(
      (visit) =>
        visit.transition.kind === "start" && visit.status !== "superseded",
    ) ?? null
  );
}

type WaitingVisitRef = Pick<
  NodeVisitContract,
  "nodeKind" | "status" | "waitFor"
>;

/** A decision wait visit a person can decide now. */
export function isAwaitingDecision(visit: WaitingVisitRef | null): boolean {
  return (
    visit?.nodeKind === "wait" &&
    visit.status === "waiting" &&
    visit.waitFor === "decision"
  );
}

/** A reply wait visit still waiting on an answer to its question. */
export function isAwaitingReply(visit: WaitingVisitRef | null): boolean {
  return (
    visit?.nodeKind === "wait" &&
    visit.status === "waiting" &&
    visit.waitFor === "reply"
  );
}

export type StepMessageGate =
  | { kind: "hidden" }
  | { kind: "disabled"; reason: string; latestHref?: string }
  | { kind: "ready" };

export type StepMessageGateInput = {
  canWriteExecutions: boolean;
  execution: RunRefs;
  /** The selected visit, or `null` when the node hasn't been visited. */
  visit: NodeVisitContract | null;
  /** The node's kind from the document, used before it has a visit. */
  nodeKind: NodeVisitContract["nodeKind"];
  /** Kind of the visit's latest task; `null` while it hasn't loaded. */
  taskKind: TaskRunContract["kind"] | null;
  /** The node's current visit, linked from a superseded visit's disabled state. */
  currentVisitHref: string | null;
  isMutating: boolean;
};

/**
 * Whether "Retry with steering" is hidden, disabled (with a reason), or ready.
 * It reruns an agent step visit with a message (decision 23 of
 * `docs/plans/conversations-never-end.md`), so it shows once the visit
 * settled: succeeded, or failed, timed out (or was abandoned) or ran out of
 * turns (a failure). A visit still running or waiting on a person, and a
 * cancelled one, don't offer it. Otherwise the gate mirrors `canRerunVisit`,
 * so it is disabled until the run settles.
 */
export function resolveStepMessageGate(
  input: StepMessageGateInput,
): StepMessageGate {
  const { visit } = input;
  if (!input.canWriteExecutions) return { kind: "hidden" };
  if ((visit?.nodeKind ?? input.nodeKind) !== "step") return { kind: "hidden" };
  if (!visit) return { kind: "hidden" };
  if (input.taskKind !== "agent") return { kind: "hidden" };
  if (visit.status === "superseded") {
    return {
      kind: "disabled",
      reason: "A later rerun replaced this visit",
      ...(input.currentVisitHref ? { latestHref: input.currentVisitHref } : {}),
    };
  }
  if (!retriesWithSteering(visit)) return { kind: "hidden" };
  if (!canRerunVisit(input.execution, visit)) {
    return {
      kind: "disabled",
      reason:
        unsettledRunReason(input.execution, (run) =>
          canRerunVisit(run, visit),
        ) ?? "This visit can't be rerun",
    };
  }
  if (input.isMutating) {
    return {
      kind: "disabled",
      reason: "Waiting for the current action to finish",
    };
  }
  return { kind: "ready" };
}

/**
 * Whether "Ask a question about this" shows: a step visit that has settled
 * (not queued, running or waiting on a person), for a member with
 * `executions:write`.
 */
export function canAskAboutVisit(
  canWriteExecutions: boolean,
  visit: NodeVisitContract | null,
): visit is NodeVisitContract {
  if (!canWriteExecutions || visit?.nodeKind !== "step") return false;
  switch (deriveVisitDisplayStatus(visit)) {
    case "queued":
    case "running":
    case "waiting":
      return false;
    default:
      return visit.tasks.length > 0;
  }
}

/**
 * Whether a step visit settled in a way "Retry with steering" answers:
 * succeeded, or failed, timed out or abandoned.
 */
export function retriesWithSteering(
  visit: Pick<NodeVisitContract, "status" | "tasks">,
): boolean {
  switch (deriveVisitDisplayStatus(visit)) {
    case "succeeded":
    case "failed":
    case "timeout":
    case "abandoned":
      return true;
    default:
      return false;
  }
}
