"use client";

import HourglassEmptyIcon from "@mui/icons-material/HourglassEmpty";
import PersonOutlineIcon from "@mui/icons-material/PersonOutline";
import { CircularProgress } from "@mui/material";
import { usePrefersReducedMotion } from "@/components/executions/activity-shimmer";

export const STATUS_GLYPH_COLOR = {
  inProgress: "warning.main",
  queued: "text.disabled",
  waitingOnPerson: "warning.main",
  waitingOnYou: "error.main",
} as const;

type StatusGlyphProps = {
  kind: "inProgress" | "queued" | "waitingOnPerson";
  size: number;
  waitingOnYou?: boolean;
};

export function StatusGlyph({
  kind,
  size,
  waitingOnYou = false,
}: StatusGlyphProps) {
  const reducedMotion = usePrefersReducedMotion();

  switch (kind) {
    case "inProgress":
      return (
        <CircularProgress
          color="warning"
          size={size}
          variant={reducedMotion ? "determinate" : "indeterminate"}
          value={reducedMotion ? 75 : undefined}
        />
      );
    case "queued":
      return (
        <HourglassEmptyIcon
          sx={{ fontSize: size, color: STATUS_GLYPH_COLOR.queued }}
        />
      );
    case "waitingOnPerson":
      return (
        <PersonOutlineIcon
          sx={{
            fontSize: size,
            color: waitingOnYou
              ? STATUS_GLYPH_COLOR.waitingOnYou
              : STATUS_GLYPH_COLOR.waitingOnPerson,
          }}
        />
      );
  }
}
