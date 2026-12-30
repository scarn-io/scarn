import type {
  NodeVisitContract,
  PipelineExecutionContract,
} from "@scarn/api/frontend-contracts";
import { lastMatching, type ExecutionStepItem } from "./execution-step-items";
import { laneLabel, visitLabel, visitTiming } from "./visit-labels";
import {
  deriveVisitDisplayStatus,
  pickWorstVisitStatus,
  VISIT_STATUS_LABELS,
  type VisitDisplayStatus,
} from "./visit-status";

type VisitTiming = ReturnType<typeof visitTiming>;

/** One visit in the run rail, named and annotated. */
export type VisitTimelineEntry = {
  visit: NodeVisitContract;
  status: VisitDisplayStatus;
  /** The node's title, then the lane's name for a visit in a lane. */
  label: string;
  /** The lane's name (`laneLabel`) for a visit in a lane; else `null`. */
  laneName: string | null;
  /** Runs in a lane (an `each` item, an `all` route, a merge continuation). */
  inLane: boolean;
  /** What happened there: the choice made, the error, how the run ended. */
  note: string;
  /** Lanes a merge visit joined; 0 for any other visit. */
  mergedLanes: number;
};

type TimelineRun = Pick<
  PipelineExecutionContract,
  "visits" | "lanes" | "laneGroups" | "error" | "endNodeId"
>;

type VisitResult = NodeVisitContract["result"];

const resultField = (result: VisitResult, key: string) =>
  result && typeof result === "object" && !Array.isArray(result)
    ? result[key]
    : undefined;

const readString = (result: VisitResult, key: string): string | null => {
  const field = resultField(result, key);
  return typeof field === "string" ? field : null;
};

const readBoolean = (result: VisitResult, key: string): boolean | null => {
  const field = resultField(result, key);
  return typeof field === "boolean" ? field : null;
};

function visitNote(
  run: TimelineRun,
  visit: NodeVisitContract,
  status: VisitDisplayStatus,
  viewerUserId: string | null,
): string {
  if (visit.nodeKind === "fail") {
    const reason =
      visit.error?.name ??
      (run.endNodeId === visit.nodeId ? run.error?.name : undefined);
    return reason ? `ended · ${reason}` : "ended";
  }
  if (visit.nodeKind === "succeed") return "finished";
  if (visit.error) return visit.error.message || visit.error.name;
  if (visit.waitFor === "decision") {
    const action = readString(visit.result, "action");
    if (action) {
      const chooser =
        viewerUserId !== null && visit.resolvedByUserId === viewerUserId
          ? "you chose"
          : "chose";
      return `${chooser} ${action}`;
    }
  }
  if (visit.waitFor === "reply") {
    const replied = readBoolean(visit.result, "replied");
    if (replied === true) return "answered";
    if (replied === false) return "continued without a reply";
  }
  return VISIT_STATUS_LABELS[status].toLowerCase();
}

/**
 * One arrival of the run at a step: a lone visit, or the lanes of one split
 * that reached the step together.
 */
export type VisitTimelinePass = {
  /** 1-based, among the step's current (non-superseded) passes. */
  number: number;
  /** The visit a click on the pass opens: its latest. */
  entry: VisitTimelineEntry;
  /** Worst status across the pass's visits. */
  status: VisitDisplayStatus;
  timing: VisitTiming;
  /**
   * The lane visits of a split that reached the step more than once, oldest
   * first; empty for a lone visit (in a lane or not).
   */
  lanes: VisitTimelineEntry[];
};

/** One row of the run rail: a step the run reached, with its passes nested. */
export type VisitTimelineStep = {
  nodeId: string;
  title: string;
  /** Worst status across current visits; `superseded` when all were. */
  status: VisitDisplayStatus;
  /** The visit a click on the step opens: the step's default visit. */
  entry: VisitTimelineEntry;
  /** The note of the visit that decides the step's status. */
  note: string;
  timing: VisitTiming;
  running: boolean;
  /** The latest pass's lanes: how many succeeded of how many ran. */
  lanes: { done: number; total: number } | null;
  /** Current passes, oldest first. */
  passes: VisitTimelinePass[];
  /** Visits a rerun superseded, oldest first, each named by `visitLabel`. */
  superseded: { entry: VisitTimelineEntry; label: string }[];
  /** Every visit to the step, oldest first. */
  entries: VisitTimelineEntry[];
};

const LIVE_STATUSES: ReadonlySet<VisitDisplayStatus> = new Set([
  "queued",
  "running",
]);

/** From the first visit's start to the last one's end; open while any runs. */
function spanTiming(entries: readonly VisitTimelineEntry[]): VisitTiming {
  const timings = entries.flatMap((entry) => {
    const timing = visitTiming(entry.visit);
    return timing ? [timing] : [];
  });
  const startedAt = timings.map((timing) => timing.startedAt).sort()[0];
  if (startedAt === undefined) return null;
  const completed = timings.flatMap((timing) =>
    timing.completedAt === null ? [] : [timing.completedAt],
  );
  return {
    startedAt,
    completedAt:
      completed.length === timings.length
        ? (completed.sort().at(-1) ?? null)
        : null,
  };
}

function groupPasses(
  run: TimelineRun,
  current: readonly VisitTimelineEntry[],
): VisitTimelinePass[] {
  const passes = new Map<string, VisitTimelineEntry[]>();
  const laneArrivals = new Map<string, number>();
  for (const entry of current) {
    const { visit } = entry;
    const lane =
      visit.laneId === null
        ? undefined
        : run.lanes.find((candidate) => candidate.id === visit.laneId);
    let key: string = visit.id;
    if (lane && lane.origin !== "merge") {
      const arrival = laneArrivals.get(lane.id) ?? 0;
      laneArrivals.set(lane.id, arrival + 1);
      key = `${lane.laneGroupId}:${String(arrival)}`;
    }
    passes.set(key, [...(passes.get(key) ?? []), entry]);
  }
  return [...passes.values()].flatMap((entries, index) => {
    const latest = entries.at(-1);
    if (!latest) return [];
    return [
      {
        number: index + 1,
        entry: latest,
        status:
          pickWorstVisitStatus(entries.map((entry) => entry.status)) ??
          latest.status,
        timing: spanTiming(entries),
        lanes: entries.length > 1 ? entries : [],
      },
    ];
  });
}

/**
 * The run rail's tree: one row per step the run reached, in the order it
 * first reached them, with the step's passes and lanes nested under it.
 * Built from `buildExecutionStepItems`, so a row and its step always agree.
 */
export function buildVisitTimeline(
  run: TimelineRun,
  steps: readonly ExecutionStepItem[],
  viewerUserId: string | null = null,
): VisitTimelineStep[] {
  const nodeTitle = (nodeId: string) =>
    steps.find((step) => step.nodeId === nodeId)?.title ?? nodeId;
  const toEntry = (visit: NodeVisitContract): VisitTimelineEntry => {
    const status = deriveVisitDisplayStatus(visit);
    const lane =
      visit.laneId === null
        ? undefined
        : run.lanes.find((candidate) => candidate.id === visit.laneId);
    const title = nodeTitle(visit.nodeId);
    return {
      visit,
      status,
      label: lane ? `${title} · ${laneLabel(run, lane, nodeTitle)}` : title,
      laneName: lane ? laneLabel(run, lane, nodeTitle) : null,
      inLane: visit.laneId !== null,
      note: visitNote(run, visit, status, viewerUserId),
      mergedLanes:
        visit.transition.kind === "merge"
          ? run.lanes.filter((lane) => lane.mergedIntoVisitId === visit.id)
              .length
          : 0,
    };
  };

  return steps
    .filter((step) => step.visits.length > 0)
    .map((step) => ({ step, entries: step.visits.map(toEntry) }))
    .sort(
      (left, right) =>
        (left.step.visits[0]?.createdAt ?? "").localeCompare(
          right.step.visits[0]?.createdAt ?? "",
        ) || left.step.position - right.step.position,
    )
    .flatMap(({ step, entries }): VisitTimelineStep[] => {
      const entry =
        entries.find((candidate) => candidate.visit.id === step.visit?.id) ??
        entries.at(-1);
      if (!entry) return [];
      const current = entries.filter(
        (candidate) => candidate.status !== "superseded",
      );
      const status = step.status ?? entry.status;
      const decisive =
        lastMatching(current, (candidate) => candidate.status === status) ??
        entry;
      const passes = groupPasses(run, current);
      const latestLanes = passes.at(-1)?.lanes ?? [];
      return [
        {
          nodeId: step.nodeId,
          title: step.title,
          status,
          entry,
          note: decisive.note,
          timing: spanTiming(current.length > 0 ? current : [entry]),
          running: current.some((candidate) =>
            LIVE_STATUSES.has(candidate.status),
          ),
          lanes:
            latestLanes.length > 0
              ? {
                  done: latestLanes.filter(
                    (lane) => lane.status === "succeeded",
                  ).length,
                  total: latestLanes.length,
                }
              : null,
          passes,
          superseded: entries.flatMap((candidate, index) =>
            candidate.status === "superseded"
              ? [
                  {
                    entry: candidate,
                    label: visitLabel(run, candidate.visit, index, nodeTitle),
                  },
                ]
              : [],
          ),
          entries,
        },
      ];
    });
}

/** The rail step holding a visit, if any. */
export function findTimelineStep(
  steps: readonly VisitTimelineStep[],
  visitId: string | null,
): VisitTimelineStep | null {
  if (visitId === null) return null;
  return (
    steps.find((step) =>
      step.entries.some((entry) => entry.visit.id === visitId),
    ) ?? null
  );
}
