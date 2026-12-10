"use client";

/**
 * The project's five newest runs under the sidebar nav. Polls slowly (the
 * Runs page keeps its own faster poll) and refreshes on `notifyInboxChanged`
 * through `usePolledLoad`, which also pauses while the tab is hidden.
 */

import { Box, ButtonBase, Typography } from "@mui/material";
import Link from "next/link";
import { projectSubPath } from "@/app/(protected)/projects/_lib/project-routing";
import { compactAge } from "./runs/run-row-parts";
import { RUN_STATUS_LABEL, runStatusColor } from "./runs/run-status";
import type { ProjectRun } from "./runs/runs-api";
import { useProjectRuns } from "./runs/use-project-runs";

export const RECENT_RUNS_LIMIT = 5;
export const RECENT_RUNS_POLL_MS = 60_000;

const ALL_RUNS = { status: "all" } as const;

function RecentRunRow({ run, href }: { run: ProjectRun; href: string }) {
  return (
    <ButtonBase
      component={Link}
      href={href}
      data-testid="sidebar-recent-run"
      sx={{
        width: "100%",
        justifyContent: "flex-start",
        gap: 1,
        px: 1.25,
        py: 0.6,
        borderRadius: 1.5,
        fontSize: 13,
        color: "var(--color-text-muted)",
        "&:hover": {
          bgcolor: "var(--color-bg-hover)",
          color: "var(--color-text)",
        },
      }}
    >
      <Box
        component="span"
        role="img"
        aria-label={RUN_STATUS_LABEL[run.status]}
        data-status={run.status}
        sx={(theme) => ({
          width: 7,
          height: 7,
          flexShrink: 0,
          borderRadius: "50%",
          bgcolor: runStatusColor(theme, run.status),
        })}
      />
      <Box
        component="span"
        sx={{
          flex: 1,
          minWidth: 0,
          textAlign: "left",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        <Box
          component="span"
          sx={{ fontFamily: "var(--font-mono)", fontSize: 12, mr: 0.75 }}
        >
          {run.workItem?.platformKey ?? "Task"}
        </Box>
        {run.title}
      </Box>
      <Box
        component="time"
        dateTime={run.updatedAt}
        sx={{ fontSize: 11, color: "text.disabled", flexShrink: 0 }}
      >
        {compactAge(run.updatedAt)}
      </Box>
    </ButtonBase>
  );
}

export function ProjectSidebarRecent({
  username,
  projectSlug,
  projectId,
}: {
  username: string;
  projectSlug: string;
  projectId: string;
}) {
  const { runs, loading } = useProjectRuns(
    projectId,
    ALL_RUNS,
    RECENT_RUNS_POLL_MS,
    RECENT_RUNS_LIMIT,
  );

  return (
    <Box
      component="section"
      aria-label="Recent runs"
      data-testid="sidebar-recent"
      sx={{ mt: 2 }}
    >
      <Typography
        sx={{
          px: 1.25,
          mb: 0.5,
          fontSize: 11.5,
          color: "text.secondary",
          fontWeight: 600,
        }}
      >
        Recent
      </Typography>
      {runs.slice(0, RECENT_RUNS_LIMIT).map((run) => (
        <RecentRunRow
          key={run.id}
          run={run}
          href={projectSubPath(username, projectSlug, ...run.href.split("/"))}
        />
      ))}
      {!loading && runs.length === 0 ? (
        <Typography sx={{ px: 1.25, fontSize: 12.5, color: "text.disabled" }}>
          No runs yet
        </Typography>
      ) : null}
    </Box>
  );
}
