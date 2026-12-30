"use client";

/**
 * The pipeline run page's header: the shared {@link RunHeader} (breadcrumb,
 * title, status pill, caption) carrying the run's actions — Re-run from
 * start and Details. It scrolls away with the page; the selected step's
 * status line (`StepStatusLine`) sits under it, in the step page.
 */

import ReplayIcon from "@mui/icons-material/Replay";
import ViewSidebarOutlinedIcon from "@mui/icons-material/ViewSidebarOutlined";
import { Box, Button, Typography } from "@mui/material";
import type { Ref } from "react";
import { RunHeader, type RunHeaderProps } from "@/components/runs/run-header";

export type ExecutionDetailHeaderProps = Pick<
  RunHeaderProps,
  "run" | "viewerUserId" | "stepsSoFar" | "placesAtOnce"
> & {
  /** The title while the run's row is not loaded (or is not a row). */
  fallbackTitle: string;
  /** Reruns the whole run from its first visit; `null` when it can't be. */
  onRerun: (() => void) | null;
  rerunDisabled: boolean;
  /** Rerun is a write action — hidden for a non-member viewer of a public
   * project (issue #150). */
  canRerun?: boolean;
  pendingActionLabel: string;
  detailsOpen: boolean;
  onToggleDetails: () => void;
  ref?: Ref<HTMLDivElement>;
};

export function ExecutionDetailHeader({
  run,
  viewerUserId,
  stepsSoFar,
  placesAtOnce,
  fallbackTitle,
  onRerun,
  rerunDisabled,
  canRerun = true,
  pendingActionLabel,
  detailsOpen,
  onToggleDetails,
  ref,
}: ExecutionDetailHeaderProps) {
  const actions = (
    <>
      {pendingActionLabel ? (
        <Typography
          variant="body2"
          color="text.secondary"
          sx={{ whiteSpace: "nowrap" }}
        >
          {pendingActionLabel}
        </Typography>
      ) : null}
      {canRerun && onRerun ? (
        <Button
          variant="outlined"
          size="small"
          disabled={rerunDisabled}
          startIcon={<ReplayIcon fontSize="small" />}
          onClick={onRerun}
          sx={{ flexShrink: 0 }}
        >
          Re-run from start
        </Button>
      ) : null}
      <Button
        variant="text"
        size="small"
        aria-pressed={detailsOpen}
        startIcon={<ViewSidebarOutlinedIcon sx={{ transform: "scaleX(-1)" }} />}
        onClick={onToggleDetails}
        sx={{
          flexShrink: 0,
          color: detailsOpen ? "text.primary" : "text.secondary",
          "&:hover": { color: "text.primary" },
        }}
      >
        Details
      </Button>
    </>
  );

  return (
    <Box ref={ref} sx={{ flexShrink: 0, backgroundColor: "background.paper" }}>
      <RunHeader
        run={run}
        viewerUserId={viewerUserId}
        stepsSoFar={stepsSoFar}
        placesAtOnce={placesAtOnce}
        fallbackTitle={run ? undefined : fallbackTitle}
        actions={actions}
      />
    </Box>
  );
}
