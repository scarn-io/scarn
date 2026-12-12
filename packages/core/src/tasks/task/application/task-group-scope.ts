import type { TaskEntity } from "../domain/task-entity";
import type { ConcurrencyGroupKey } from "./task-repo";

/**
 * Which group instance was full: its kind, name and scope (a work item ID, a
 * pipeline run ID for a run with no work item, or `''` project-wide).
 * `scopeIsRun` is set when the scope is a run, so the copy says "on this run".
 */
export type FullConcurrencyGroup = Pick<
  ConcurrencyGroupKey,
  "kind" | "name" | "scope"
> & { scopeIsRun?: boolean | undefined };

/** `group`, marked as scoped to `task`'s run when its scope is the run's ID. */
export const scopedToTask = <Group extends FullConcurrencyGroup>(
  group: Group,
  task: Pick<TaskEntity, "pipelineRunId">,
): Group => ({
  ...group,
  scopeIsRun: task.pipelineRunId !== null && group.scope === task.pipelineRunId,
});

/** Where a scoped group's copy says it is full. */
export const scopeText = (group: FullConcurrencyGroup) =>
  group.scopeIsRun === true ? "on this run" : "on this work item";

export const fullGroupText = (group: FullConcurrencyGroup) => {
  switch (group.kind) {
    case "step":
      return {
        message: `The concurrency group of step "${group.name}" ${scopeText(group)} is full`,
        meta: { stepKey: group.name },
      };
    case "schedule":
      return {
        message: `The concurrency group of schedule ${group.name} is full`,
        meta: { scheduleId: group.name },
      };
    case "event_rule":
      return {
        message: `The concurrency group of event rule ${group.name} is full`,
        meta: { eventRuleId: group.name },
      };
    case "named":
      return {
        message: `The concurrency group "${group.name}" is full`,
        meta: {},
      };
    case "chat":
      return {
        message: `The chat concurrency group of ${group.name} is full`,
        meta: {},
      };
  }
};
