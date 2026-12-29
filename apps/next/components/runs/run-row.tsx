"use client";

/**
 * One row of the Runs list: the status icon; the title with what ran and
 * the outcome as pills; the run's one-line status; a muted meta line (the
 * work item key, when it started and who started it); and when it last
 * changed.
 *
 * The whole row is one link (the title's `::after` stretches over it), so
 * middle-click opens the run in a new tab. The pills, the work item key and
 * the starter sit above it and add their qualifier to the query instead. A
 * scheduled Task has no work item; its schedule takes that place, linking
 * to the schedule's history.
 */

import { Box, Typography } from "@mui/material";
import { colors } from "@scarn/design-tokens";
import Link from "next/link";
import type { ReactNode } from "react";
import { useProjectPath } from "@/components/project-route-context";
import { StatusLine, StatusMark } from "./run-status";
import {
  OutcomePill,
  QueryLink,
  Starter,
  WhatRanPill,
  type RunsHrefOf,
} from "./run-row-links";
import { ScheduleRef, Updated, agoText, runStatusText } from "./run-row-parts";
import type { ProjectRun } from "./runs-api";

export type RunRowProps = {
  run: ProjectRun;
  /** Whose runs read as "you"; `null` for a guest. */
  viewerUserId: string | null;
  /** The list's current query, which the row's filter links add to. */
  query: string;
  hrefOf: RunsHrefOf;
  divider?: boolean;
  /** A leading slot before the status icon, e.g. a selection checkbox. */
  leading?: ReactNode;
};

export function RunRow({
  run,
  viewerUserId,
  query,
  hrefOf,
  divider = false,
  leading,
}: RunRowProps) {
  const buildPath = useProjectPath();
  const filter = { query, hrefOf };
  const { workItem } = run;
  const schedule = run.startedBy.kind === "schedule" ? run.startedBy : null;

  return (
    <Box
      data-testid="run-row"
      data-run-id={run.id}
      sx={{
        position: "relative",
        display: "grid",
        gridTemplateColumns: `${leading ? "auto " : ""}16px minmax(0, 1fr) auto`,
        columnGap: 1,
        alignItems: "start",
        px: 2,
        py: 1,
        borderTop: divider ? `1px solid ${colors.borderMuted}` : 0,
        "&:hover": { bgcolor: colors.bgHover },
        "&:has(a[data-run-link]:focus-visible)": {
          outline: `2px solid ${colors.accentEmphasis}`,
          outlineOffset: -2,
        },
      }}
    >
      {leading ? (
        <Box sx={{ position: "relative", zIndex: 1 }}>{leading}</Box>
      ) : null}
      <Box sx={{ pt: "2px" }}>
        <StatusMark status={run.status} />
      </Box>
      <Box sx={{ minWidth: 0 }}>
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            flexWrap: "wrap",
            columnGap: 0.75,
            rowGap: 0.5,
            minWidth: 0,
          }}
        >
          <Box
            component={Link}
            href={buildPath(...run.href.split("/"))}
            data-run-link
            sx={{
              fontSize: 16,
              fontWeight: 600,
              lineHeight: 1.5,
              color: colors.text,
              textDecoration: "none",
              outline: "none",
              minWidth: 0,
              overflowWrap: "anywhere",
              "&:hover": { color: colors.accentFg },
              "&::after": { content: '""', position: "absolute", inset: 0 },
            }}
          >
            {run.title}
          </Box>
          <WhatRanPill run={run} filter={filter} />
          {run.outcome ? (
            <OutcomePill
              status={run.status}
              outcome={run.outcome}
              filter={filter}
            />
          ) : null}
        </Box>
        <StatusLine status={run.status}>{runStatusText(run)}</StatusLine>
        <Typography
          data-testid="run-row-meta"
          noWrap
          component="div"
          sx={{ fontSize: 12, mt: 0.5, color: colors.textMuted }}
        >
          {workItem ? (
            <>
              <QueryLink
                filter={filter}
                qualifier="item"
                value={workItem.platformKey}
              >
                {workItem.platformKey}
              </QueryLink>
              {workItem.parent ? (
                <>
                  {" in "}
                  <QueryLink
                    filter={filter}
                    qualifier="item"
                    value={workItem.parent.platformKey}
                  >
                    {workItem.parent.platformKey}
                  </QueryLink>
                </>
              ) : null}
              {" · "}
            </>
          ) : schedule ? (
            <>
              <ScheduleRef startedBy={schedule} />
              {" · "}
            </>
          ) : null}
          {`started ${agoText(run.createdAt)} by `}
          <Starter run={run} viewerUserId={viewerUserId} filter={filter} />
        </Typography>
      </Box>
      <Updated value={run.updatedAt} />
    </Box>
  );
}
