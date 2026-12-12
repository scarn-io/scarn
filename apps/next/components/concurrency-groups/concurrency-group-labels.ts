/**
 * How the UI words a concurrency group's kind, scope and limit.
 */
import type { ConcurrencyGroupContract } from "@scarn/core/pipeline-definitions/concurrency-group/contracts/concurrency-group-contracts";

type ConcurrencyGroupKind = ConcurrencyGroupContract["kind"];

export const CONCURRENCY_GROUP_KIND_LABELS: Record<
  ConcurrencyGroupKind,
  string
> = {
  step: "Step",
  schedule: "Schedule",
  event_rule: "Event rule",
  named: "Named",
  chat: "Chat",
};

export const concurrencyGroupPerLabel = (
  per: ConcurrencyGroupContract["per"],
): string => (per === "project" ? "Project" : "Per work item");

/** `max 2, waiting 5`, or `No limit` for a step group without one. */
export const concurrencyGroupLimitText = ({
  max,
  waiting,
}: Pick<ConcurrencyGroupContract, "max" | "waiting">): string =>
  max === null
    ? "No limit"
    : `max ${String(max)}, waiting ${String(waiting ?? 0)}`;
