"use client";

/**
 * The pipeline run page's header: the shared {@link RunHeader} (breadcrumb,
 * title, status pill, caption) carrying the attempt picker and the run's
 * actions — Re-run all steps and Details. It scrolls away with the page; the
 * selected step's status line (`StepStatusLine`) sits under it, in the step
 * page.
 */

import ReplayIcon from "@mui/icons-material/Replay";
import ViewSidebarOutlinedIcon from "@mui/icons-material/ViewSidebarOutlined";
import { Box, Button, Tooltip, Typography } from "@mui/material";
import type { ReactNode, Ref } from "react";
import { RunHeader, type RunHeaderProps } from "@/components/runs/run-header";

/** Drops the icon so the attempt picker and both actions fit a phone's row. */
const compactOnPhoneSx = {
  px: { xs: 1, sm: 1.5 },
  "& .MuiButton-startIcon": { display: { xs: "none", sm: "inherit" } },
} as const;

export type ExecutionDetailHeaderProps = Pick<
  RunHeaderProps,
  "run" | "viewerUserId" | "stepsSoFar" | "placesAtOnce"
> & {
  /** The title while the run's row is not loaded (or is not a row). */
  fallbackTitle: string;
  /** Reruns the whole run from its first visit; `null` when it can't be. */
  onRerun: (() => void) | null;
  /** Why the rerun is shown disabled; `null` hides it when it can't be. */
  rerunBlockedReason?: string | null;
  rerunDisabled: boolean;
  /** Rerun is a write action — hidden for a non-member viewer of a public
   * project (issue #150). */
  canRerun?: boolean;
  pendingActionLabel: string;
  detailsOpen: boolean;
  onToggleDetails: () => void;
  attemptPicker?: ReactNode;
  ref?: Ref<HTMLDivElement>;
};

export function ExecutionDetailHeader({
  run,
  viewerUserId,
  stepsSoFar,
  placesAtOnce,
  fallbackTitle,
  onRerun,
  rerunBlockedReason = null,
  rerunDisabled,
  canRerun = true,
  pendingActionLabel,
  detailsOpen,
  onToggleDetails,
  attemptPicker,
  ref,
}: ExecutionDetailHeaderProps) {
  const rerunButton = (
    <Button
      variant="outlined"
      size="small"
      disabled={rerunDisabled || !onRerun}
      startIcon={<ReplayIcon fontSize="small" />}
      onClick={onRerun ?? undefined}
      sx={{ flexShrink: 0, ...compactOnPhoneSx }}
    >
      Re-run all steps
    </Button>
  );

  const actions = (
    <>
      {pendingActionLabel ? (
        <Typography
          variant="body2"
          color="text.secondary"
          sx={{ whiteSpace: "nowrap", width: { xs: "100%", sm: "auto" } }}
        >
          {pendingActionLabel}
        </Typography>
      ) : null}
      {attemptPicker}
      {canRerun && onRerun ? rerunButton : null}
      {canRerun && !onRerun && rerunBlockedReason ? (
        <Tooltip title={rerunBlockedReason}>
          <Box
            component="span"
            role="group"
            tabIndex={0}
            sx={{ flexShrink: 0 }}
          >
            {rerunButton}
          </Box>
        </Tooltip>
      ) : null}
      <Button
        variant="text"
        size="small"
        aria-pressed={detailsOpen}
        startIcon={<ViewSidebarOutlinedIcon sx={{ transform: "scaleX(-1)" }} />}
        onClick={onToggleDetails}
        sx={{
          flexShrink: 0,
          ...compactOnPhoneSx,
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
