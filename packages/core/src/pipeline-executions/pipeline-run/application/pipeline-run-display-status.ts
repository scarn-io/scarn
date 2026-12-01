import type { PipelineDocument } from "@scarn/sdk/contracts/pipeline-document";
import type {
  PipelineExecutionDisplayStatus,
  WaitFor,
} from "../contracts/pipeline-run-contracts";
import type { NodeKind, VisitStatus } from "../domain/engine/types";
import type { PipelineRunStatus } from "../domain/pipeline-run-entity";

/**
 * The run-level derivations the detail view (`GET /pipeline-executions/:id`)
 * and the Runs list share, over just the facts they read, so both read paths
 * derive the same status, wait and open nodes.
 */

/** What the derivations read of one visit. */
export type DisplayVisitFacts = {
  id: string;
  nodeId: string;
  nodeKind: NodeKind;
  status: VisitStatus;
};

/** What the derivations read of one run. */
export type DisplayRunFacts = {
  status: PipelineRunStatus;
  visits: readonly DisplayVisitFacts[];
};

/** The statuses of a visit the run is still at. */
export const openVisitStatuses = [
  "active",
  "waiting",
] as const satisfies readonly VisitStatus[];

export const isOpenVisitStatus = (status: VisitStatus): boolean =>
  (openVisitStatuses as readonly VisitStatus[]).includes(status);

/** What the wait node `nodeId` waits for; null when it isn't a decision or reply wait. */
export const waitForOf = (
  document: PipelineDocument | null,
  nodeId: string,
): WaitFor | null => {
  const node = document?.nodes[nodeId];
  return node?.kind === "wait" &&
    (node.for === "decision" || node.for === "reply")
    ? node.for
    : null;
};

/**
 * What the API shows for a run. An `active` run is `running` when any open
 * step visit's latest Task is running (liveness overlay applied), else
 * `queued`.
 */
export const deriveDisplayStatus = (
  run: DisplayRunFacts,
  latestTaskRunning: (visitId: string) => boolean,
): PipelineExecutionDisplayStatus => {
  if (run.status !== "active") {
    return run.status;
  }
  const running = run.visits.some(
    (visit) =>
      visit.nodeKind === "step" &&
      isOpenVisitStatus(visit.status) &&
      latestTaskRunning(visit.id),
  );
  return running ? "running" : "queued";
};

/**
 * `reply` when any waiting visit waits for one (a reply wait, or a step visit
 * whose agent handed the conversation to a person), else `decision`; null
 * unless the run is waiting.
 */
export const deriveWaitingFor = (
  run: DisplayRunFacts,
  document: PipelineDocument | null,
): WaitFor | null => {
  if (run.status !== "waiting") {
    return null;
  }
  const waits = run.visits
    .filter((visit) => visit.status === "waiting")
    .map((visit) =>
      visit.nodeKind === "step" ? "reply" : waitForOf(document, visit.nodeId),
    );
  return waits.includes("reply")
    ? "reply"
    : waits.includes("decision")
      ? "decision"
      : null;
};

/** The distinct nodes of the run's open visits, in visit order. */
export const openNodeIdsOf = (
  visits: readonly DisplayVisitFacts[],
): string[] => [
  ...new Set(
    visits
      .filter((visit) => isOpenVisitStatus(visit.status))
      .map((visit) => visit.nodeId),
  ),
];
