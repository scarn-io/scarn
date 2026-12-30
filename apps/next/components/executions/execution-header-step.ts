import type { NodeVisitContract } from "@scarn/api/frontend-contracts";
import type { ExecutionStepItem } from "./execution-step-items";
import type { VisitDisplayStatus } from "./visit-status";

/**
 * The selected step as the step page's status line (`StepStatusLine`) and
 * sticky tab bar name it, with what its `⋯` menu (`StepActionsMenu`: the
 * visit's details, Re-run from here, Copy link, the raw visit) needs.
 */
export type ExecutionHeaderStep = {
  name: string;
  /** The selected visit's lane name (`laneLabel`); `null` outside a lane. */
  lane: string | null;
  status: VisitDisplayStatus | null;
  /** The selected visit; `null` when the node hasn't been visited. */
  visit: NodeVisitContract | null;
  /** A path and query that open this step (Copy link to this step). */
  href: string;
  /** Reruns the selected visit; `null` when it can't be rerun. */
  onRerun: (() => void) | null;
};

/** The status line's step for the selected step. */
export function buildHeaderStep({
  step,
  lane = null,
  status,
  visit,
  href,
  onRerun,
}: {
  step: ExecutionStepItem;
  lane?: string | null;
  status: VisitDisplayStatus | null;
  visit: NodeVisitContract | null;
  href: string;
  onRerun: (() => void) | null;
}): ExecutionHeaderStep {
  return { name: step.title, lane, status, visit, href, onRerun };
}
