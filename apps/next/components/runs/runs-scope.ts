/**
 * What the Runs list is scoped to, in words: the work item an `item:` or
 * the schedule a `schedule:` qualifier names, and the title that scope
 * gives the page.
 */
import { valuesOf } from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-query-edit";
import type { ProjectRun } from "./runs-api";

export type ScopedWorkItem = { platformKey: string; title: string };

/** The work item an `item:` value (its id or key) names, found on the loaded rows. */
export function scopedWorkItem(
  itemId: string | undefined,
  runs: readonly ProjectRun[],
): ScopedWorkItem | null {
  if (itemId === undefined) return null;
  const named = (candidate: { id: string; platformKey: string } | undefined) =>
    candidate !== undefined &&
    (candidate.id === itemId ||
      candidate.platformKey.toLowerCase() === itemId.toLowerCase());
  for (const run of runs) {
    const { workItem } = run;
    if (named(workItem ?? undefined)) return workItem;
    if (named(workItem?.parent ?? undefined)) return workItem?.parent ?? null;
  }
  return null;
}

/** `<automation title or key> · <rule key>`, e.g. `Poll Linear · hourly`. */
export type ScopedSchedule = { label: string; removed: boolean };

/** The schedule a `schedule:` value names, found on the loaded rows. */
export function scopedSchedule(
  scheduleId: string | undefined,
  runs: readonly ProjectRun[],
): ScopedSchedule | null {
  if (scheduleId === undefined) return null;
  for (const { startedBy } of runs) {
    if (startedBy.kind === "schedule" && startedBy.schedule.id === scheduleId) {
      return {
        label: `${startedBy.title ?? startedBy.key} · ${startedBy.schedule.key}`,
        removed: startedBy.schedule.removed,
      };
    }
  }
  return null;
}

export type RunsScope = {
  title: string;
  subtitle?: string | undefined;
  /** The work item key, when an `item:` names one the rows know. */
  itemKey: string | null;
};

/**
 * The page title an `item:` or `schedule:` scope gives the list, e.g.
 * "Runs for GH-286" or a schedule's history; `null` for any other query.
 */
export function runsScopeOf(
  query: string,
  runs: readonly ProjectRun[],
): RunsScope | null {
  const itemValue = valuesOf(query, "item")[0];
  if (itemValue !== undefined) {
    const item = scopedWorkItem(itemValue, runs);
    return item
      ? {
          title: `Runs for ${item.platformKey}`,
          subtitle: item.title,
          itemKey: item.platformKey,
        }
      : { title: "Runs for this work item", itemKey: null };
  }
  const scheduleValue = valuesOf(query, "schedule")[0];
  if (scheduleValue !== undefined) {
    const schedule = scopedSchedule(scheduleValue, runs);
    return {
      title: schedule?.label ?? "Scheduled",
      subtitle:
        schedule?.removed === true
          ? "This schedule has been removed."
          : undefined,
      itemKey: null,
    };
  }
  return null;
}
