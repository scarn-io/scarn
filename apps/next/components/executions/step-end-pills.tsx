"use client";

/**
 * A step's pills under its transcript (decision 23): "Retry with steering",
 * which opens the rerun-with-message composer in place, and "Ask a question
 * about this", which opens the composer that starts a Chat about the step
 * (`onAsk`).
 */

import { Button, Stack } from "@mui/material";
import { alpha } from "@mui/material/styles";
import ReplayIcon from "@mui/icons-material/Replay";
import ChatBubbleOutlineIcon from "@mui/icons-material/ChatBubbleOutline";
import type { ReactNode } from "react";

export function StepEndPills({
  onRetry,
  onAsk,
}: {
  /** Absent when the step can't be retried with steering. */
  onRetry?: () => void;
  /** Absent when the viewer can't ask about the step (yet). */
  onAsk?: () => void;
}) {
  if (!onRetry && !onAsk) return null;
  return (
    <Stack
      direction="row"
      spacing={1}
      useFlexGap
      flexWrap="wrap"
      sx={{ pt: 1, pb: 2 }}
      data-testid="step-end-pills"
    >
      {onRetry ? (
        <Pill icon={<ReplayIcon />} onClick={onRetry}>
          Retry with steering
        </Pill>
      ) : null}
      {onAsk ? (
        <Pill icon={<ChatBubbleOutlineIcon />} onClick={onAsk}>
          Ask a question about this
        </Pill>
      ) : null}
    </Stack>
  );
}

function Pill({
  icon,
  onClick,
  children,
}: {
  icon: ReactNode;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      variant="outlined"
      size="small"
      startIcon={icon}
      onClick={onClick}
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
