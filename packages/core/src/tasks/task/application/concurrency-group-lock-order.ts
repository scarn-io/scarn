/**
 * The order concurrency group instances are locked in. Every transaction
 * that locks several instances takes them sorted by lock key, so two of them
 * never wait on each other (ADR 0024, plan decision 8).
 */
import type { ConcurrencyGroupKey } from "./task-repo";

/** One mutex per admission scope: `''` for a rule without `concurrency.key`, else the resolved key. */
export const eventRuleConcurrencyLockKey = (
  projectId: string,
  eventRuleId: string,
  scope: string,
): string => `task-concurrency-event-rule:${projectId}:${eventRuleId}:${scope}`;

/** The advisory lock key of a group instance; step and schedule keys predate the group rows. */
export const concurrencyGroupLockKey = (group: ConcurrencyGroupKey): string => {
  switch (group.kind) {
    case "step":
      return `task-concurrency:${group.projectId}:${group.scope}:${group.name}`;
    case "schedule":
      return `task-concurrency-schedule:${group.projectId}:${group.name}`;
    case "event_rule":
      return eventRuleConcurrencyLockKey(
        group.projectId,
        group.name,
        group.scope,
      );
    case "named":
      return `task-concurrency-named:${group.projectId}:${group.name}:${group.scope}`;
    case "chat":
      return `task-concurrency-chat:${group.projectId}:${group.name}`;
  }
};

/** The group instances, each once, sorted by lock key. */
export const inLockOrder = (
  groups: readonly ConcurrencyGroupKey[],
): ConcurrencyGroupKey[] => {
  const byKey = new Map<string, ConcurrencyGroupKey>();
  for (const group of groups) {
    const key = concurrencyGroupLockKey(group);
    if (!byKey.has(key)) {
      byKey.set(key, group);
    }
  }
  return [...byKey.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, group]) => group);
};

/** The instances that have a limit, each once, sorted by lock key: the ones admission locks and counts. */
export const limitedInLockOrder = (
  groups: readonly ConcurrencyGroupKey[],
): ConcurrencyGroupKey[] =>
  inLockOrder(groups.filter((each) => each.max !== null));
