import type { JsonObject } from "@scarn/shared-core/pipelines";
import type {
  laneGroupStatusValues,
  laneStatusValues,
} from "./pipeline-run-contracts";
import type { VisitTransition } from "./pipeline-run-routing";

/**
 * What started a run attempt: the run itself (`start`), or a person
 * re-running, steering or overruling a settled run.
 */
export const runAttemptKindValues = [
  "start",
  "rerun",
  "steer",
  "overrule",
  "rerun_failed",
] as const;

export type RunAttemptKind = (typeof runAttemptKindValues)[number];

/** A lane group's mutable state when an attempt ended. */
export type AttemptLaneGroupState = {
  status: (typeof laneGroupStatusValues)[number];
  laneCount: number;
};

/** A lane's mutable state when an attempt ended. */
export type AttemptLaneState = {
  status: (typeof laneStatusValues)[number];
  arrivedAtNodeId: string | null;
  arrivalArgs: JsonObject | null;
  arrivedFromVisitId: string | null;
  arrivalTransition: VisitTransition | null;
  mergedIntoVisitId: string | null;
};

/**
 * `lanes_json`: every lane group and lane of the run when an attempt ended,
 * by id. One that is missing didn't exist in that attempt.
 */
export type AttemptLanes = {
  laneGroups: Record<string, AttemptLaneGroupState>;
  lanes: Record<string, AttemptLaneState>;
};
