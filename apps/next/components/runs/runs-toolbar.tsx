"use client";

/**
 * Above the Runs list: the search row (Views, the query box and New task)
 * and a link that clears the query back to the default. Below it, the list
 * header: the status buckets with their counts on the left and the facet
 * menus on the right. Every control just links to another query.
 */

import { Box, Button } from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { colors } from "@scarn/design-tokens";
import Link from "next/link";
import type { ReactNode } from "react";
import {
  projectRunBucketValues,
  type ProjectRunBucket,
  type ProjectRunStatus,
} from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-contracts";
import {
  DEFAULT_RUNS_QUERY,
  RUNS_QUERY_BUCKET_LABEL,
  type RunsQueryVocabulary,
} from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-query";
import {
  valuesOf,
  withValues,
} from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-query-edit";
import {
  useIsProjectMember,
  useProjectPath,
} from "@/components/project-route-context";
import { StatusMarkIcon } from "./run-status";
import type { RunsCounts } from "./runs-api";
import { RunsSearchBar } from "./runs-search-bar";
import { RunsViewsMenu } from "./runs-views-menu";

const BUCKET_ICON: Record<ProjectRunBucket, ProjectRunStatus> = {
  "needs-you": "needs-you",
  "in-progress": "running",
  finished: "done",
};

export type RunsToolbarProps = {
  /** The whole query, as the URL's `q` holds it. */
  query: string;
  /** What the API ignored in `query`. */
  problems?: readonly string[];
  /** Real values the search box suggests. */
  vocabulary?: RunsQueryVocabulary;
  /** The list URL showing `query`. */
  hrefOf: (query: string) => string;
  /** Applies a query typed into the search box. */
  onSearch: (query: string) => void;
};

export function RunsToolbar({
  query,
  problems,
  vocabulary,
  hrefOf,
  onSearch,
}: RunsToolbarProps) {
  const isMember = useIsProjectMember();
  const projectPath = useProjectPath();
  return (
    <>
      <Box sx={{ display: "flex", gap: 1, alignItems: "flex-start", mb: 2 }}>
        <RunsSearchBar
          value={query}
          onSubmit={onSearch}
          problems={problems}
          vocabulary={vocabulary}
          leading={<RunsViewsMenu query={query} hrefOf={hrefOf} />}
        />
        {isMember ? (
          <Button
            component={Link}
            href={projectPath()}
            variant="contained"
            disableElevation
            sx={{
              height: 32,
              px: 1.5,
              borderRadius: "6px",
              fontSize: 14,
              fontWeight: 500,
              textTransform: "none",
              whiteSpace: "nowrap",
              flexShrink: 0,
            }}
          >
            New task
          </Button>
        ) : null}
      </Box>
      {query.trim() !== DEFAULT_RUNS_QUERY ? (
        <ClearQueryLink href={hrefOf(DEFAULT_RUNS_QUERY)} />
      ) : null}
    </>
  );
}

function ClearQueryLink({ href }: { href: string }) {
  return (
    <Box
      component={Link}
      href={href}
      scroll={false}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: 1,
        mb: 2,
        color: colors.textMuted,
        fontSize: 14,
        fontWeight: 600,
        textDecoration: "none",
        "&:hover": { color: colors.accentFg },
        "&:hover > span": { bgcolor: colors.accentEmphasis },
      }}
    >
      <Box
        component="span"
        sx={{
          width: 18,
          height: 18,
          borderRadius: "6px",
          display: "grid",
          placeItems: "center",
          bgcolor: colors.textDim,
          color: colors.bg,
        }}
      >
        <CloseIcon sx={{ fontSize: 14 }} />
      </Box>
      Clear current search query, filters, and sorts
    </Box>
  );
}

export type RunsListHeaderProps = {
  query: string;
  counts: RunsCounts | null;
  /** The list URL showing `query`. */
  hrefOf: (query: string) => string;
  /** The facet menus, on the right. */
  filters: ReactNode;
  /** Shown before the buckets, e.g. a select-all checkbox. */
  leading?: ReactNode;
  /** Shown before the facet menus, e.g. batch selection. */
  actions?: ReactNode;
};

/**
 * The list's header row. A bucket is on when it is the query's only `is:`;
 * clicking it again drops `is:`, which lists every run.
 */
export function RunsListHeader({
  query,
  counts,
  hrefOf,
  filters,
  leading,
  actions,
}: RunsListHeaderProps) {
  const buckets = valuesOf(query, "is");
  return (
    <Box
      data-testid="runs-list-header"
      sx={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        columnGap: 2,
        rowGap: 0.5,
        minHeight: 52,
        px: 2,
        py: 1,
        bgcolor: colors.bgElev,
      }}
    >
      {leading}
      <Box
        role="tablist"
        aria-label="Run status"
        sx={{ display: "flex", gap: 2, flexWrap: "wrap", flex: 1, minWidth: 0 }}
      >
        {projectRunBucketValues.map((bucket) => {
          const on = buckets.length === 1 && buckets[0] === bucket;
          return (
            <BucketTab
              key={bucket}
              bucket={bucket}
              on={on}
              count={counts?.buckets[bucket]}
              href={hrefOf(withValues(query, "is", on ? [] : [bucket]))}
            />
          );
        })}
      </Box>
      <Box
        sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1 }}
      >
        {actions}
        {filters}
      </Box>
    </Box>
  );
}

function BucketTab({
  bucket,
  on,
  count,
  href,
}: {
  bucket: ProjectRunBucket;
  on: boolean;
  count: number | undefined;
  href: string;
}) {
  return (
    <Box
      component={Link}
      href={href}
      scroll={false}
      role="tab"
      aria-selected={on}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: 0.75,
        fontSize: 14,
        fontWeight: on ? 600 : 400,
        color: on ? colors.text : colors.textMuted,
        textDecoration: "none",
        "&:hover": { color: colors.text },
        "& svg": { display: "block" },
      }}
    >
      <Box component="span" aria-hidden sx={{ display: "grid", lineHeight: 0 }}>
        <StatusMarkIcon status={BUCKET_ICON[bucket]} />
      </Box>
      {RUNS_QUERY_BUCKET_LABEL[bucket]}
      <Box
        component="span"
        data-testid="runs-tab-count"
        sx={{ color: on ? colors.text : colors.textMuted }}
      >
        {count === undefined ? "–" : count.toLocaleString("en-US")}
      </Box>
    </Box>
  );
}
