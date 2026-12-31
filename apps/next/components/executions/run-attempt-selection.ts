/**
 * Which attempt a run page link opens, and which step stays selected when
 * the page switches to another attempt.
 */
import type {
  NodeVisitContract,
  PipelineExecutionContract,
} from "@scarn/api/frontend-contracts";
import {
  parseExecutionDetailSelection,
  parseUnplacedVisitId,
  type AttemptLink,
  type StepNavSelection,
} from "./execution-detail-params";
import {
  buildExecutionStepItems,
  defaultVisit,
  resolveSelectedVisit,
  selectionForVisit,
} from "./execution-step-items";
import { landingVisit, openingVisit } from "./landing-visit";
import { knownAttemptNumber, lastAttemptShowing } from "./run-attempt-view";

/**
 * The attempt a link opens: the one it names, else the last one that shows
 * the visit it names, else the latest. A visit beside another node's
 * `?step=` is ignored, as `resolveSelectedVisit` does. `execution` is the
 * whole run, not an attempt's view.
 */
export function attemptForLink(
  execution: Pick<
    PipelineExecutionContract,
    "attempts" | "attemptNumber" | "visits"
  >,
  link: AttemptLink,
): number {
  if (link.attempt !== null) return knownAttemptNumber(execution, link.attempt);
  const visit = execution.visits.find(
    (candidate) =>
      candidate.id === link.visitId &&
      (link.nodeId === null || candidate.nodeId === link.nodeId),
  );
  return visit
    ? lastAttemptShowing(execution, visit)
    : knownAttemptNumber(execution, null);
}

/** The step selected before a switch; `visit` is null when it had none. */
export type SelectedStepRef = {
  nodeId: string;
  visit: Pick<NodeVisitContract, "id" | "laneId"> | null;
};

/** The step the params select in an attempt (its view), as the page reads them. */
export function selectedStepIn(
  attempt: Pick<PipelineExecutionContract, "visits">,
  params: URLSearchParams,
): SelectedStepRef | null {
  const selection = parseExecutionDetailSelection(params);
  if (selection.kind === "overview") {
    const visit = openingVisit(attempt, parseUnplacedVisitId(params));
    return visit && { nodeId: visit.nodeId, visit };
  }
  const { nodeId, visitId } = selection;
  const steps = buildExecutionStepItems({ execution: attempt, version: null });
  const step = steps.find((item) => item.nodeId === nodeId) ?? null;
  return { nodeId, visit: resolveSelectedVisit(step, visitId) };
}

type AttemptLanes = Pick<
  PipelineExecutionContract,
  "visits" | "lanes" | "laneGroups"
>;

/**
 * A lane's place, the same in every attempt that ran its split: the node that
 * split and the lane's index or route there, up through the lanes around it.
 * A `match: "all"` lane goes by its route alone, since overruling a route away
 * and back gives it a new index.
 */
function lanePlace(attempt: AttemptLanes, laneId: string): string | null {
  const lane = attempt.lanes.find(({ id }) => id === laneId);
  const group = attempt.laneGroups.find(({ id }) => id === lane?.laneGroupId);
  const split = attempt.visits.find(({ id }) => id === group?.spawnedByVisitId);
  if (!lane || !group || !split) return null;
  const parent =
    group.parentLaneId === null ? "" : lanePlace(attempt, group.parentLaneId);
  if (parent === null) return null;
  const { route, origin } = lane;
  const index = group.kind === "all" && origin === "split" ? null : lane.index;
  return JSON.stringify([
    parent,
    split.nodeId,
    origin,
    route.kind,
    route.index,
    index,
  ]);
}

/**
 * The selection to keep on switching from an attempt to another (`source` and
 * `target`, their views): the same visit, else the node's visit in the same
 * lane, or in the lane at the same place when the split ran again, else the
 * node's latest visit, else the landing visit.
 */
export function selectionInAttempt(
  target: AttemptLanes,
  selected: SelectedStepRef | null,
  source: AttemptLanes,
): StepNavSelection {
  const steps = buildExecutionStepItems({ execution: target, version: null });
  const step = steps.find((item) => item.nodeId === selected?.nodeId);
  const visits = step?.visits ?? [];
  const previous = selected?.visit;
  const place = previous?.laneId ? lanePlace(source, previous.laneId) : null;
  const visit =
    visits.find((candidate) => candidate.id === previous?.id) ??
    defaultVisit(
      visits.filter((candidate) => candidate.laneId === previous?.laneId),
    ) ??
    defaultVisit(
      visits.filter(
        ({ laneId }) =>
          place !== null &&
          laneId !== null &&
          lanePlace(target, laneId) === place,
      ),
    ) ??
    step?.visit ??
    landingVisit(target);
  return visit ? selectionForVisit(steps, visit) : { kind: "overview" };
}
