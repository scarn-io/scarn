"use client";

import { useCallback, useMemo, useState } from "react";
import { usePolledLoad } from "@/components/use-polled-load";
import {
  RUNS_PAGE_SIZE,
  RUNS_POLL_MS,
  fetchProjectRuns,
  type ProjectRun,
  type RunsCounts,
} from "./runs-api";
import { runsQueryFromKey, runsQueryKey, type RunsQuery } from "./runs-params";

export type ProjectRunsData = {
  runs: ProjectRun[];
  counts: RunsCounts | null;
  /** What the API ignored in the query, e.g. an unknown qualifier. */
  problems: string[];
  /** The cursor of the page after this one; `null` on the last page. */
  nextCursor: string | null;
  /** True until the page for the current query arrives. */
  loading: boolean;
  error: string;
  refresh: () => void;
};

const NO_PROBLEMS: string[] = [];

type Loaded = {
  key: string;
  runs: ProjectRun[];
  counts: RunsCounts | null;
  problems: string[];
  nextCursor: string | null;
  error: string;
};

/**
 * One page of the Runs list for `query` (its `before` picks the page),
 * re-read every {@link RUNS_POLL_MS} while the tab is visible and whenever
 * an inbox action fires `notifyInboxChanged`.
 */
export function useProjectRuns(
  projectId: string,
  query: RunsQuery,
  pollIntervalMs: number = RUNS_POLL_MS,
  pageSize: number = RUNS_PAGE_SIZE,
): ProjectRunsData {
  const key = runsQueryKey(query);
  const stableQuery = useMemo(() => runsQueryFromKey(key), [key]);
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  const load = useCallback(
    async (isCancelled: () => boolean) => {
      try {
        const page = await fetchProjectRuns(projectId, stableQuery, {
          limit: pageSize,
        });
        if (isCancelled()) return;
        setLoaded({
          key,
          runs: page.runs,
          counts: page.counts,
          problems: page.problems,
          nextCursor: page.nextCursor,
          error: "",
        });
      } catch {
        if (isCancelled()) return;
        setLoaded((previous) => ({
          key,
          runs: previous?.key === key ? previous.runs : [],
          counts: previous?.key === key ? previous.counts : null,
          problems: previous?.key === key ? previous.problems : [],
          nextCursor: previous?.key === key ? previous.nextCursor : null,
          error: "Could not load runs.",
        }));
      }
    },
    [projectId, key, stableQuery, pageSize],
  );

  const refresh = usePolledLoad(load, true, pollIntervalMs);

  const current = loaded?.key === key ? loaded : null;
  return {
    runs: current?.runs ?? [],
    counts: current?.counts ?? null,
    problems: current?.problems ?? NO_PROBLEMS,
    nextCursor: current?.nextCursor ?? null,
    loading: current === null,
    error: current?.error ?? "",
    refresh,
  };
}
