import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { ConcurrencyGroupContract } from "../contracts/concurrency-group-contracts";
import {
  noConcurrencyGroupReferences,
  type ConcurrencyGroupReferences,
  type ConcurrencyGroupWithCounts,
} from "./concurrency-group-repo";

/**
 * A step, schedule or chat group is used by its own step, schedule or chat
 * config source; a named group by what `references` (`listReferences`)
 * found for it.
 */
const usedByOf = (
  { group }: ConcurrencyGroupWithCounts,
  references: ConcurrencyGroupReferences | undefined,
): ConcurrencyGroupReferences => {
  switch (group.kind) {
    case "step":
      return { ...noConcurrencyGroupReferences(), stepKeys: [group.name] };
    case "schedule":
      return {
        ...noConcurrencyGroupReferences(),
        scheduleIds: [parseUuidV7(group.name)],
      };
    case "chat":
      return { ...noConcurrencyGroupReferences(), chatConfigs: [group.name] };
    case "event_rule":
      return {
        ...noConcurrencyGroupReferences(),
        eventRuleIds: [parseUuidV7(group.name)],
      };
    case "named":
      return references ?? noConcurrencyGroupReferences();
  }
};

export const concurrencyGroupToContract = (
  row: ConcurrencyGroupWithCounts,
  references?: ConcurrencyGroupReferences,
): ConcurrencyGroupContract => ({
  id: row.group.id,
  projectId: row.group.projectId,
  kind: row.group.kind,
  name: row.group.name,
  per: row.group.per,
  max: row.group.limit?.max ?? null,
  waiting: row.group.limit?.waiting ?? null,
  description: row.group.description,
  liveTasks: row.liveTasks,
  waitingTasks: row.waitingTasks,
  usedBy: usedByOf(row, references),
  updatedAt: row.group.updatedAt.toISOString(),
});
