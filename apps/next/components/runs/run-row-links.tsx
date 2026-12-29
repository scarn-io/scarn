"use client";

/**
 * The parts of a Runs row that filter the list when clicked, like GitHub's
 * clickable labels: the What ran pill, the outcome pill, the work item key
 * and who started the run. Each links to the current query with that
 * qualifier added, and sits above the row's stretched link.
 */

import { Box } from "@mui/material";
import { alpha } from "@mui/material/styles";
import SmartToyOutlinedIcon from "@mui/icons-material/SmartToyOutlined";
import { colors } from "@scarn/design-tokens";
import {
  quoteValue,
  valuesOf,
  withValues,
} from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-query-edit";
import {
  RUNS_QUERY_ME,
  RUNS_QUERY_SCHEDULED,
} from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-query-keys";
import type { ProjectRunStatus } from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-contracts";
import Link from "next/link";
import type { ReactNode } from "react";
import { KindIcon, runNowByText, startedByText } from "./run-row-parts";
import { runStatusColor } from "./run-status";
import type { ProjectRun } from "./runs-api";

/** Builds the Runs list URL for a query. */
export type RunsHrefOf = (query: string) => string;

/** `query` with `value` added to its `key:` qualifier, unless already there. */
export function withValueAdded(
  query: string,
  key: string,
  value: string,
): string {
  const current = valuesOf(query, key);
  if (current.some((v) => v.toLowerCase() === value.toLowerCase())) {
    return query;
  }
  return withValues(query, key, [...current, value]);
}

export type RowFilter = { query: string; hrefOf: RunsHrefOf };

const pillSx = {
  display: "inline-flex",
  alignItems: "center",
  height: 20,
  px: 1,
  borderRadius: 99,
  fontSize: 12,
  fontWeight: 500,
  lineHeight: 1,
  whiteSpace: "nowrap",
} as const;

export function QueryLink({
  filter,
  qualifier,
  value,
  pill = false,
  children,
}: {
  filter: RowFilter;
  qualifier: string;
  value: string;
  /** No underline on hover, for pills that style their own hover. */
  pill?: boolean;
  children: ReactNode;
}) {
  return (
    <Box
      component={Link}
      href={filter.hrefOf(withValueAdded(filter.query, qualifier, value))}
      scroll={false}
      title={`Filter by ${qualifier}:${quoteValue(value)}`}
      data-filter={qualifier}
      onClick={(event: React.MouseEvent) => {
        event.stopPropagation();
      }}
      sx={{
        position: "relative",
        zIndex: 1,
        display: pill ? "inline-flex" : "inline",
        color: "inherit",
        textDecoration: "none",
        "&:hover": pill
          ? { filter: "brightness(1.25)" }
          : { color: colors.accentFg },
        "&:focus-visible": {
          outline: `2px solid ${colors.accentEmphasis}`,
          outlineOffset: 1,
          borderRadius: "6px",
        },
      }}
    >
      {children}
    </Box>
  );
}

/** What ran as a grey label pill: filters by the pipeline, step or `kind:task`. */
export function WhatRanPill({
  run,
  filter,
}: {
  run: ProjectRun;
  filter: RowFilter;
}) {
  const { whatRan } = run;
  return (
    <QueryLink
      filter={filter}
      qualifier={whatRan.kind === "task" ? "kind" : whatRan.kind}
      value={whatRan.kind === "task" ? "task" : whatRan.name}
      pill
    >
      <Box
        component="span"
        data-testid="run-row-what-ran"
        sx={{
          ...pillSx,
          border: `1px solid ${colors.border}`,
          bgcolor: colors.bgElev,
          color: colors.textMuted,
          "& svg": { color: "inherit" },
          "& > span": { color: "inherit" },
        }}
      >
        <KindIcon kind={run.type} />
        {whatRan.name}
      </Box>
    </QueryLink>
  );
}

/** An `ended` run's error label or a `failed` run's error code, coloured by status. */
export function OutcomePill({
  status,
  outcome,
  filter,
}: {
  status: ProjectRunStatus;
  outcome: string;
  filter: RowFilter;
}) {
  return (
    <QueryLink filter={filter} qualifier="outcome" value={outcome} pill>
      <Box
        component="span"
        data-testid="run-row-outcome"
        sx={(theme) => {
          const color = runStatusColor(theme, status);
          return {
            ...pillSx,
            color,
            border: `1px solid ${alpha(color, 0.4)}`,
            bgcolor: alpha(color, 0.15),
          };
        }}
      >
        {outcome}
      </Box>
    </QueryLink>
  );
}

const starterIconSx = { fontSize: 13, verticalAlign: "-2px", mr: 0.4 };

/**
 * Who started the run, from the viewer's side, linking to `by:` when the
 * query can name them: `@me`, a person, an automation or `scheduled`.
 */
export function Starter({
  run,
  viewerUserId,
  filter,
}: {
  run: ProjectRun;
  viewerUserId: string | null;
  filter: RowFilter;
}) {
  const { startedBy } = run;
  const link = (value: string, children: ReactNode) => (
    <QueryLink filter={filter} qualifier="by" value={value}>
      {children}
    </QueryLink>
  );
  const plain = (text: string) => (
    <Box component="span" data-started-by={startedBy.kind}>
      {text}
    </Box>
  );
  switch (startedBy.kind) {
    case "user": {
      const text = startedByText(startedBy, viewerUserId);
      if (text === "you") return link(RUNS_QUERY_ME, plain(text));
      return startedBy.username
        ? link(startedBy.username, plain(text))
        : plain(text);
    }
    case "automation":
      return link(
        startedBy.title ?? startedBy.key,
        <Box component="span" data-started-by="automation">
          <SmartToyOutlinedIcon sx={starterIconSx} />
          {startedBy.title ?? startedBy.key}
        </Box>,
      );
    case "schedule": {
      const { user } = startedBy;
      if (user === null) {
        return link(
          RUNS_QUERY_SCHEDULED,
          <Box component="span" data-started-by="schedule">
            its schedule
          </Box>,
        );
      }
      const who = runNowByText(user, viewerUserId);
      const value = who === "you" ? RUNS_QUERY_ME : user.username;
      const text = `${who} (Run now)`;
      return value ? link(value, plain(text)) : plain(text);
    }
    case "integration":
    case "system":
      return plain(startedByText(startedBy, viewerUserId));
  }
}
