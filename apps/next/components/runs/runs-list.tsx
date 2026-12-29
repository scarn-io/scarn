"use client";

/**
 * The Runs tab: one row per thing an agent did (a pipeline run, or a step,
 * prompt or no-work-item Task started on its own), under a search box, the
 * status buckets and the facet menus. All of it is one Runs query in the
 * URL (`?q=`); the client reads the URL and navigates to change it. An old
 * `?status&whatRan&…` URL is rewritten into `?q=`.
 */

import { Alert, Box, LinearProgress } from "@mui/material";
import { colors } from "@scarn/design-tokens";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { runsQueryVocabularyOf } from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-query-vocabulary";
import { fetchProjectAutomations } from "@/app/(protected)/projects/_lib/project-work-items";
import { authClient } from "@/app/_lib/auth-client";
import { CONTENT_MAX_WIDTH } from "@/components/theme-provider";
import { RunRow } from "./run-row";
import { rememberRunsQuery } from "./runs-back-target";
import { RunsEmpty } from "./runs-empty";
import { RunsFilterMenus, type RunsAutomation } from "./runs-filter-menus";
import { RunsHeader } from "./runs-header";
import { RunsPager, RunsProTip } from "./runs-pager";
import { useRunsPaging } from "./runs-paging";
import {
  hasLegacyRunsParams,
  parseRunsNav,
  runsNavHref,
  runsNavSearch,
  runsQueryOf,
} from "./runs-params";
import { runsScopeOf } from "./runs-scope";
import { useRunsSelection } from "./runs-selection";
import { RunsListHeader, RunsToolbar } from "./runs-toolbar";
import { useProjectRuns } from "./use-project-runs";

/** The project's automations for the Started by menu; empty if they fail to load. */
function useRunsAutomations(projectId: string): RunsAutomation[] {
  const [automations, setAutomations] = useState<RunsAutomation[]>([]);
  useEffect(() => {
    let cancelled = false;
    fetchProjectAutomations(projectId)
      .then((list) => {
        if (cancelled) return;
        setAutomations(
          list
            .map((automation) => ({
              id: automation.id,
              label: automation.title ?? automation.key,
              scope: automation.scope,
            }))
            .sort((left, right) => left.label.localeCompare(right.label)),
        );
      })
      .catch(() => {
        if (!cancelled) setAutomations([]);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);
  return automations;
}

export function RunsList({ projectId }: { projectId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchParamsString = searchParams.toString();
  const nav = useMemo(
    () => parseRunsNav(new URLSearchParams(searchParamsString)),
    [searchParamsString],
  );
  const query = useMemo(() => runsQueryOf(nav), [nav]);
  const legacy = hasLegacyRunsParams(new URLSearchParams(searchParamsString));
  const rewrittenRef = useRef<string | null>(null);
  useEffect(() => {
    if (!legacy) {
      rememberRunsQuery(projectId, runsNavSearch(nav));
      return;
    }
    if (rewrittenRef.current === searchParamsString) return;
    rewrittenRef.current = searchParamsString;
    router.replace(runsNavHref(pathname, nav), { scroll: false });
  }, [legacy, router, pathname, projectId, nav, searchParamsString]);
  const { runs, counts, problems, nextCursor, loading, error, refresh } =
    useProjectRuns(projectId, query);
  const paging = useRunsPaging({
    projectId,
    pathname,
    nav,
    nextCursor,
    shown: runs.length,
  });
  const selection = useRunsSelection({
    runs,
    queryKey: searchParamsString,
    onCancelled: refresh,
  });
  const automations = useRunsAutomations(projectId);
  const viewerUserId = authClient.useSession().data?.user.id ?? null;

  const hrefFor = useCallback(
    (edit: (q: string) => string) =>
      runsNavHref(pathname, { q: edit(nav.q).trim() }),
    [pathname, nav],
  );
  const hrefOf = useCallback(
    (query: string) => hrefFor(() => query),
    [hrefFor],
  );
  const onSearch = useCallback(
    (query: string) => {
      router.push(hrefOf(query), { scroll: false });
    },
    [router, hrefOf],
  );
  const vocabulary = useMemo(
    () => (counts ? runsQueryVocabularyOf(counts) : undefined),
    [counts],
  );

  const scope = runsScopeOf(nav.q, runs);
  const header = (
    <RunsListHeader
      query={nav.q}
      counts={counts}
      hrefOf={hrefOf}
      leading={selection.headerLeading}
      actions={selection.actions}
      filters={
        <RunsFilterMenus
          query={nav.q}
          counts={counts}
          automations={automations}
          hrefOf={hrefOf}
        />
      }
    />
  );

  return (
    <Box
      component="section"
      sx={{ flex: 1, minHeight: 0, minWidth: 0, overflowY: "auto" }}
    >
      <Box
        sx={{
          maxWidth: CONTENT_MAX_WIDTH,
          mx: "auto",
          px: { xs: 2, md: 4 },
          py: 3,
        }}
      >
        {scope ? (
          <RunsHeader title={scope.title} subtitle={scope.subtitle} />
        ) : null}
        <RunsToolbar
          query={nav.q}
          problems={problems}
          vocabulary={vocabulary}
          hrefOf={hrefOf}
          onSearch={onSearch}
        />
        {selection.feedback}
        {error ? (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error}
          </Alert>
        ) : null}
        <Box
          data-testid="runs-list"
          sx={{
            border: `1px solid ${colors.border}`,
            borderRadius: "6px",
            overflow: "hidden",
          }}
        >
          {header}
          {loading ? (
            <LinearProgress aria-label="Loading runs" />
          ) : runs.length > 0 ? (
            runs.map((run) => (
              <RunRow
                key={`${run.type}:${run.id}`}
                run={run}
                viewerUserId={viewerUserId}
                query={nav.q}
                hrefOf={hrefOf}
                divider
                leading={
                  selection.selecting ? selection.leadingFor(run) : undefined
                }
              />
            ))
          ) : error ? null : (
            <Box sx={{ borderTop: `1px solid ${colors.border}` }}>
              <RunsEmpty query={nav.q} counts={counts} />
            </Box>
          )}
        </Box>
        {!loading && counts && (runs.length > 0 || paging.hasPrevious) ? (
          <RunsPager paging={paging} shown={runs.length} total={counts.total} />
        ) : null}
        <RunsProTip />
      </Box>
    </Box>
  );
}
