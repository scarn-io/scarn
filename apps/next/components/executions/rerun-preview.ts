/**
 * What re-running a settled run from one of its visits would do, for the
 * re-run dialog: which steps run again, which waits ask again and which steps
 * are carried forward. It follows the visits the way the engine does when it
 * supersedes them (`descendantsOf` in `core`'s
 * `pipeline-run/domain/engine/chain.ts`), so the two must change together.
 */
import {
  buildGraph,
  reachableFrom,
  type PipelineDocument,
} from "@scarn/shared-core/pipelines";
import type {
  LaneContract,
  NodeVisitContract,
  PipelineExecutionContract,
  PipelineVersionContract,
} from "@scarn/api/frontend-contracts";
import { nodeTitle } from "./overrule-routes";
import { laneLabel } from "./visit-labels";

type RerunRun = Pick<
  PipelineExecutionContract,
  "attemptNumber" | "visits" | "lanes" | "laneGroups"
>;

/** One node's visits in one group of the preview. */
export type RerunPreviewStep = {
  nodeId: string;
  title: string;
  /**
   * Which of the node's visits these are ("Item 1", "Visit 2"), and "failed"
   * or "cancelled" on a carried one; empty when it had one visit that did
   * neither.
   */
  labels: string[];
  /** What a wait asks for; `null` for a step. */
  waitFor: NodeVisitContract["waitFor"];
};

export type RerunPreview = {
  /** The attempt the re-run starts. */
  attemptNumber: number;
  /** The step or wait it starts from, with its lane when it ran in several. */
  target: RerunPreviewStep;
  /** Steps of the last attempt that are replaced, the target first. */
  runsAgain: RerunPreviewStep[];
  /** Waits of the last attempt that are replaced: decisions and replies. */
  asksAgain: RerunPreviewStep[];
  /** Steps and waits that keep their result. */
  carriedForward: RerunPreviewStep[];
  /** Steps can follow the target, so the attempt may not run what is listed. */
  mayDiffer: boolean;
  /** The version is missing, so a merge was assumed to run again. */
  approximate: boolean;
};

const MAX_LABELS = 3;

/** The step's title with its labels: "Check edit (Item 1, Item 2 and 3 more)". */
export function describeStep({ title, labels }: RerunPreviewStep): string {
  if (labels.length === 0) return title;
  const shown = labels.slice(0, MAX_LABELS).join(", ");
  const hidden = labels.length - MAX_LABELS;
  return hidden > 0
    ? `${title} (${shown} and ${String(hidden)} more)`
    : `${title} (${shown})`;
}

function lanePath(run: RerunRun, laneId: string | null): LaneContract[] {
  const path: LaneContract[] = [];
  let current = laneId;
  while (current !== null) {
    const lane = run.lanes.find((candidate) => candidate.id === current);
    if (!lane) break;
    path.unshift(lane);
    current =
      run.laneGroups.find((group) => group.id === lane.laneGroupId)
        ?.parentLaneId ?? null;
  }
  return path;
}

function supersededBy(
  run: RerunRun,
  current: readonly NodeVisitContract[],
  target: NodeVisitContract,
  reachable: ((nodeId: string) => ReadonlySet<string>) | null,
): { ids: ReadonlySet<string>; approximate: boolean } {
  const ids = new Set<string>([target.id]);
  const queue = [target];
  let approximate = false;
  const reaches = (from: string, to: string) => {
    if (reachable) return reachable(from).has(to);
    approximate = true;
    return true;
  };
  for (let from = queue.shift(); from; from = queue.shift()) {
    const { id, nodeId, laneId } = from;
    const enclosing = new Set<string>(
      lanePath(run, laneId).map((lane) => lane.laneGroupId),
    );
    const spawned = new Set<string>(
      run.laneGroups
        .filter((group) => group.spawnedByVisitId === id)
        .map((group) => group.id),
    );
    const spawnedLanes = new Set<string>(
      run.lanes
        .filter((lane) => spawned.has(lane.laneGroupId))
        .map((lane) => lane.id),
    );
    for (const visit of current) {
      if (ids.has(visit.id)) continue;
      const mergeOf = visit.fromLaneGroupId;
      const follows =
        (visit.laneId !== null && spawnedLanes.has(visit.laneId)) ||
        (mergeOf === null
          ? visit.fromVisitId === id
          : spawned.has(mergeOf) ||
            (enclosing.has(mergeOf) && reaches(nodeId, visit.nodeId)));
      if (follows) {
        ids.add(visit.id);
        queue.push(visit);
      }
    }
  }
  return { ids, approximate };
}

function groupVisits<K>(
  visits: readonly NodeVisitContract[],
  keyOf: (visit: NodeVisitContract) => K,
): Map<K, NodeVisitContract[]> {
  const groups = new Map<K, NodeVisitContract[]>();
  for (const visit of visits) {
    const key = keyOf(visit);
    groups.set(key, [...(groups.get(key) ?? []), visit]);
  }
  return groups;
}

/** Names each visit apart from its node's other visits; `""` for an only visit. */
function visitNames(
  run: RerunRun,
  visits: readonly NodeVisitContract[],
  titleOf: (nodeId: string) => string,
): Map<string, string> {
  const names = new Map<string, string>();
  const byNode = groupVisits(visits, (visit) => visit.nodeId);
  for (const nodeVisits of byNode.values()) {
    if (nodeVisits.length === 1) continue;
    const byLane = groupVisits(nodeVisits, (visit) => visit.laneId);
    for (const [laneId, laneVisits] of byLane) {
      const lane = lanePath(run, laneId)
        .map((entry) => laneLabel(run, entry, titleOf))
        .join(" › ");
      laneVisits.forEach((visit, index) => {
        const nth = String(index + 1);
        const repeated = laneVisits.length > 1 ? `${lane} visit ${nth}` : lane;
        names.set(visit.id, lane === "" ? `Visit ${nth}` : repeated);
      });
    }
  }
  return names;
}

/** The preview of re-running `execution` from `target`, one of its current step or wait visits. */
export function rerunPreview(
  execution: RerunRun,
  version: PipelineVersionContract | null,
  target: NodeVisitContract,
): RerunPreview {
  const document = version
    ? (version.definition as unknown as PipelineDocument)
    : null;
  const graph = document ? buildGraph(document) : null;
  const reachable = graph
    ? (nodeId: string) => reachableFrom(graph, [nodeId])
    : null;
  const titleOf = (nodeId: string) => nodeTitle(version, nodeId);

  const current = execution.visits.filter(
    (visit) => visit.status !== "superseded",
  );
  const { ids, approximate } = supersededBy(
    execution,
    current,
    target,
    reachable,
  );
  const listed = current.filter(
    (visit) => visit.nodeKind === "step" || visit.nodeKind === "wait",
  );
  const names = visitNames(execution, listed, titleOf);

  const toSteps = (
    visits: readonly NodeVisitContract[],
    carried = false,
  ): RerunPreviewStep[] =>
    [...groupVisits(visits, (visit) => visit.nodeId)].map(
      ([nodeId, nodeVisits]) => ({
        nodeId,
        title: titleOf(nodeId),
        labels: nodeVisits
          .map((visit) => {
            const unfinished =
              carried &&
              (visit.status === "failed" || visit.status === "cancelled");
            return [names.get(visit.id), unfinished ? visit.status : ""]
              .filter(Boolean)
              .join(" ");
          })
          .filter((label) => label !== "")
          .sort((left, right) =>
            left.localeCompare(right, "en", { numeric: true }),
          ),
        waitFor: nodeVisits[0]?.waitFor ?? null,
      }),
    );

  const replaced = listed.filter((visit) => ids.has(visit.id));
  return {
    attemptNumber: execution.attemptNumber + 1,
    target: {
      nodeId: target.nodeId,
      title: titleOf(target.nodeId),
      labels: [names.get(target.id) ?? ""].filter((label) => label !== ""),
      waitFor: target.waitFor,
    },
    runsAgain: toSteps(replaced.filter((visit) => visit.nodeKind === "step")),
    asksAgain: toSteps(replaced.filter((visit) => visit.nodeKind === "wait")),
    carriedForward: toSteps(
      listed.filter((visit) => !ids.has(visit.id)),
      true,
    ),
    mayDiffer:
      !document ||
      !reachable ||
      [...reachable(target.nodeId)].some((nodeId) => {
        const kind = document.nodes[nodeId]?.kind;
        return kind === "step" || kind === "wait";
      }),
    approximate,
  };
}
