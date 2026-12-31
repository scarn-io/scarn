/**
 * One attempt of a run as an execution of its own (ADR 0044): the visits it
 * shows, with the status and routes they had then, its lanes and its outcome.
 * The graph, step list, landing visit and step page take the result and
 * don't know about attempts.
 */
import type {
  AnyJsonObject,
  AnyJsonValue,
  NodeVisitContract,
  PipelineExecutionContract,
  PipelineExecutionDisplayStatus,
  RunAttemptContract,
} from "@scarn/api/frontend-contracts";
import { readVisitRouting, sameRoute } from "./overrule-routes";

export type AttemptView = {
  /** The attempt shown: the one asked for, else the latest. */
  number: number;
  latest: boolean;
  execution: PipelineExecutionContract;
  /** The shown visits an earlier attempt created: visit id to that attempt's number. */
  carried: ReadonlyMap<string, number>;
};

type RunAttempts = Pick<
  PipelineExecutionContract,
  "attempts" | "attemptNumber"
>;

/** The run's latest attempt number, also for a run that lists no attempts. */
export const latestAttemptNumber = (execution: RunAttempts): number =>
  execution.attempts.at(-1)?.number ?? execution.attemptNumber;

/** The attempt `number` names, else the latest one. */
export const knownAttemptNumber = (
  execution: RunAttempts,
  number: number | null,
): number =>
  execution.attempts.find((attempt) => attempt.number === number)?.number ??
  latestAttemptNumber(execution);

/** Superseded before runs recorded attempts, so only attempt 1 shows it. */
const isLegacySuperseded = (visit: NodeVisitContract): boolean =>
  visit.status === "superseded" && visit.supersededInAttempt === null;

/** The last attempt that shows the visit. */
export function lastAttemptShowing(
  execution: RunAttempts,
  visit: NodeVisitContract,
): number {
  if (isLegacySuperseded(visit)) return 1;
  return visit.supersededInAttempt === null
    ? latestAttemptNumber(execution)
    : visit.supersededInAttempt - 1;
}

const isObject = (value: AnyJsonValue | undefined): value is AnyJsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The visit's routing before the next attempt started: without the overrules
 * made since, and with the routes taken before the first of them. An
 * overrule that starts an attempt has that attempt's own start time.
 */
function routingBefore(
  routing: NodeVisitContract["routing"],
  nextStartedAt: string,
): NodeVisitContract["routing"] {
  const overrules = routing?.["overrules"];
  if (!Array.isArray(overrules)) return routing;
  const boundary = Date.parse(nextStartedAt);
  const index = overrules.findIndex(
    (entry) =>
      isObject(entry) &&
      typeof entry["at"] === "string" &&
      Date.parse(entry["at"]) >= boundary,
  );
  const first = overrules[index];
  if (!isObject(first) || !Array.isArray(first["from"])) return routing;
  return {
    ...routing,
    taken: first["from"],
    overrules: overrules.slice(0, index),
  };
}

const displayStatusOf = (
  status: RunAttemptContract["status"],
): PipelineExecutionDisplayStatus => (status === "active" ? "running" : status);

/** The run's own fields as an earlier attempt ended. */
const outcomeOf = (
  execution: PipelineExecutionContract,
  attempt: RunAttemptContract,
  nextStartedAt: string,
) => ({
  runStatus: attempt.status,
  status: displayStatusOf(attempt.status),
  waitingFor: null,
  endNodeId: attempt.endNodeId,
  error: attempt.error,
  output: attempt.output,
  cancelledByUserId: attempt.cancelledByUserId,
  completedAt: attempt.completedAt,
  updatedAt: attempt.completedAt ?? nextStartedAt,
  laneGroups: execution.laneGroups.flatMap((group) => {
    const state = attempt.laneGroups[group.id];
    return state ? [{ ...group, ...state }] : [];
  }),
  lanes: execution.lanes.flatMap((lane) => {
    const state = attempt.lanes[lane.id];
    return state ? [{ ...lane, ...state }] : [];
  }),
});

/**
 * Whether an overrule took the lane's route away: the visit that split no
 * longer takes it, or takes it again in a newer lane. A lane cancelled with
 * the run keeps its route, and a continuation lane has none.
 */
function isRemovedRouteLane(
  { visits, lanes, laneGroups }: PipelineExecutionContract,
  lane: PipelineExecutionContract["lanes"][number],
): boolean {
  const group = laneGroups.find(({ id }) => id === lane.laneGroupId);
  if (
    group?.kind !== "all" ||
    lane.origin !== "split" ||
    lane.status !== "cancelled"
  ) {
    return false;
  }
  const split = visits.find(({ id }) => id === group.spawnedByVisitId);
  const taken = split ? readVisitRouting(split.routing)?.taken : null;
  if (!taken) return false;
  return (
    !taken.some((route) => sameRoute(route, lane.route)) ||
    lanes.some(
      (other) =>
        other.laneGroupId === lane.laneGroupId &&
        other.origin === "split" &&
        other.index > lane.index &&
        sameRoute(other.route, lane.route),
    )
  );
}

/**
 * The run as attempt `number` shows it; an unknown number is the latest
 * attempt, which keeps the run's live outcome. `startedAt` is the attempt's
 * own start. Lanes of a split the attempt doesn't show, and of a route
 * overruled away, are left out.
 */
export function attemptView(
  execution: PipelineExecutionContract,
  number: number,
): AttemptView {
  const shownNumber = knownAttemptNumber(execution, number);
  const attempt = execution.attempts.find(
    (candidate) => candidate.number === shownNumber,
  );
  const next = execution.attempts.find(
    (candidate) => candidate.number === shownNumber + 1,
  );

  const visits = execution.visits
    .filter(
      (visit) =>
        visit.attemptNumber <= shownNumber &&
        lastAttemptShowing(execution, visit) >= shownNumber,
    )
    .map((visit) => ({
      ...visit,
      status: visit.statusBeforeSuperseded ?? visit.status,
      routing: next
        ? routingBefore(visit.routing, next.startedAt)
        : visit.routing,
    }));
  const shown = {
    ...execution,
    ...(attempt && next ? outcomeOf(execution, attempt, next.startedAt) : {}),
    attemptNumber: shownNumber,
    startedAt:
      attempt && shownNumber > 1 ? attempt.startedAt : execution.startedAt,
    visits,
  };

  const visitIds = new Set(visits.map((visit) => visit.id));
  const laneGroups = shown.laneGroups.filter((group) =>
    visitIds.has(group.spawnedByVisitId),
  );
  const groupIds = new Set(laneGroups.map((group) => group.id));
  return {
    number: shownNumber,
    latest: shownNumber === latestAttemptNumber(execution),
    execution: {
      ...shown,
      laneGroups,
      lanes: shown.lanes.filter(
        (lane) =>
          groupIds.has(lane.laneGroupId) && !isRemovedRouteLane(shown, lane),
      ),
    },
    carried: new Map(
      visits
        .filter((visit) => visit.attemptNumber < shownNumber)
        .map((visit) => [visit.id, visit.attemptNumber]),
    ),
  };
}
