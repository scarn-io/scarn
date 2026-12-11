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
