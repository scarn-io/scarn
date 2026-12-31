"use client";

/**
 * A step's pills under its transcript (decision 23): "Retry with steering",
 * which opens the rerun-with-message composer in place, and "Ask a question
 * about this", which opens the composer that starts a Chat about the step
 * (`onAsk`).
 */

import { Button, Stack, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import ReplayIcon from "@mui/icons-material/Replay";
import ChatBubbleOutlineIcon from "@mui/icons-material/ChatBubbleOutline";
import { useId, type ReactNode } from "react";

export function StepEndPills({
  onRetry,
  retryBlockedReason,
  onAsk,
}: {
  /** Absent when the step can't be retried with steering. */
  onRetry?: () => void;
  /** Shows the retry pill disabled with this reason, when `onRetry` is absent. */
  retryBlockedReason?: string;
  /** Absent when the viewer can't ask about the step (yet). */
  onAsk?: () => void;
}) {
  const reasonId = useId();
  const blockedReason = onRetry ? undefined : retryBlockedReason;
  if (!onRetry && !blockedReason && !onAsk) return null;
  return (
    <Stack
      direction="row"
      spacing={1}
      useFlexGap
      flexWrap="wrap"
      alignItems="center"
      sx={{ pt: 1, pb: 2 }}
      data-testid="step-end-pills"
    >
      {onRetry || blockedReason ? (
        <Pill
          icon={<ReplayIcon />}
          onClick={onRetry}
          describedBy={blockedReason ? reasonId : undefined}
        >
          Retry with steering
        </Pill>
      ) : null}
      {onAsk ? (
        <Pill icon={<ChatBubbleOutlineIcon />} onClick={onAsk}>
          Ask a question about this
        </Pill>
      ) : null}
      {blockedReason ? (
        <Typography id={reasonId} variant="caption" color="text.secondary">
          {blockedReason}
        </Typography>
      ) : null}
    </Stack>
  );
}

function Pill({
  icon,
  onClick,
  describedBy,
  children,
}: {
  icon: ReactNode;
  /** Absent when the pill is disabled. */
  onClick: (() => void) | undefined;
  describedBy?: string | undefined;
  children: ReactNode;
}) {
  return (
    <Button
      variant="outlined"
      size="small"
      startIcon={icon}
      onClick={onClick}
      disabled={!onClick}
      aria-describedby={describedBy}
      sx={{
        borderRadius: 999,
        textTransform: "none",
        px: 1.75,
        color: "text.primary",
        borderColor: "divider",
        "& .MuiButton-startIcon svg": { fontSize: 16 },
        "&:hover": {
          borderColor: "text.disabled",
          backgroundColor: (theme) => alpha(theme.palette.text.primary, 0.04),
        },
      }}
    >
      {children}
    </Button>
  );
}
