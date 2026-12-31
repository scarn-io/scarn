"use client";

import { useEffect, useRef } from "react";
import type { PipelineExecutionContract } from "@scarn/api/frontend-contracts";
import type { ProjectRun } from "@/components/runs/runs-api";
import type { ExecutionDetailData } from "./use-execution-detail";

/** Re-reads the run's Runs-list row whenever the loaded run has changed. */
export function useRunRowRefresh(
  run: PipelineExecutionContract | null,
  refresh: () => void,
): void {
  const version = run
    ? `${run.status}:${run.updatedAt}:${String(run.visits.length)}`
    : null;
  const seenVersion = useRef<string | null>(null);
  useEffect(() => {
    if (version === null) return;
    const previous = seenVersion.current;
    seenVersion.current = version;
    if (previous !== null && previous !== version) refresh();
  }, [version, refresh]);
}

/**
 * Reloads a run that is no longer polled (it settled, or waits on a person)
 * when its Runs-list row, which still is, changed after it: someone else
 * started an attempt, which may have ended again since. Each read of the row
 * asks once, so a reload that fails is tried again at the row's own pace, and
 * a row older than the run asks for nothing.
 */
export function useRunReload(
  run: PipelineExecutionContract | null,
  row: ProjectRun | null,
  reload: ExecutionDetailData["reload"],
): void {
  const behind =
    run !== null &&
    row !== null &&
    run.status !== "queued" &&
    run.status !== "running" &&
    Date.parse(row.updatedAt) > Date.parse(run.updatedAt);
  const askedFor = useRef<ProjectRun | null>(null);
  useEffect(() => {
    if (!behind || askedFor.current === row) return;
    askedFor.current = row;
    void reload();
  }, [behind, row, reload]);
}
