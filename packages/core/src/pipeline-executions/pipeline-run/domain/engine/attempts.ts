/**
 * Run attempts (ADR 0044): a person re-running, steering or overruling a
 * settled run starts its next attempt. The attempt before it is recorded as
 * it ended, because the run and its lanes only hold the latest attempt.
 */
import { emit, isRunFinished, type EngineContext } from "./state";
import type { AttemptLanes } from "../../contracts/pipeline-run-attempt";
import {
  DecideError,
  type AttemptSnapshot,
  type Lane,
  type LaneGroup,
  type NewAttempt,
  type RunInfo,
} from "./types";

/** The mutable state of a run's lane groups and lanes, by id. */
export function attemptLanesOf(
  groups: readonly LaneGroup[],
  lanes: readonly Lane[],
): AttemptLanes {
  return {
    laneGroups: Object.fromEntries(
      groups.map((group) => [
        group.id,
        { status: group.status, laneCount: group.laneCount },
      ]),
    ),
    lanes: Object.fromEntries(
      lanes.map((lane) => [
        lane.id,
        {
          status: lane.status,
          arrivedAtNodeId: lane.arrivedAtNodeId,
          arrivalArgs: lane.arrivalArgs,
          arrivedFromVisitId: lane.arrivedFromVisitId,
          arrivalTransition: lane.arrivalTransition,
          mergedIntoVisitId: lane.mergedIntoVisitId,
        },
      ]),
    ),
  };
}

/** The run's outcome and lane state as they are now, copied so later commands don't change them. */
function snapshotOf(ctx: EngineContext): AttemptSnapshot {
  const { status, endNodeId, cancelledByUserId, completedAt, error, output } =
    ctx.run;
  return structuredClone({
    status,
    endNodeId,
    cancelledByUserId,
    completedAt,
    error,
    output,
    lanes: attemptLanesOf(ctx.groups, ctx.lanes),
  });
}

/** The refusal of an action that starts an attempt on a run that hasn't settled. */
export function notSettledError(run: Pick<RunInfo, "status">): DecideError {
  return new DecideError(
    "not_settled",
    `the run is ${run.status}; it must finish or be cancelled first`,
  );
}

/**
 * Starts the run's next attempt, or refuses a run that hasn't settled. Call
 * it after an action's own checks and before its first write.
 */
export function startAttempt(
  ctx: EngineContext,
  started: Pick<NewAttempt, "kind" | "fromVisitId" | "startedByUserId">,
): void {
  if (!isRunFinished(ctx.run)) {
    throw notSettledError(ctx.run);
  }
  emit(ctx, {
    type: "startAttempt",
    attempt: {
      ...started,
      number: ctx.run.attemptNumber + 1,
      startedAt: ctx.options.now,
    },
    previous: snapshotOf(ctx),
  });
}
