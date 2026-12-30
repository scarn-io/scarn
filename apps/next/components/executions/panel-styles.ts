import type { SxProps, Theme } from "@mui/material";

/**
 * Emphasised callout panel for a single message (e.g. "step not run",
 * "accepted by user"). `tone` selects the accent border + tint.
 */
export function calloutPanelSx(
  tone: "neutral" | "info" | "error" = "neutral",
): SxProps<Theme> {
  const borderColor =
    tone === "info" ? "info.main" : tone === "error" ? "error.main" : "divider";
  return {
    p: 2,
    borderRadius: 1.5,
    border: 1,
    borderColor,
    backgroundColor: (theme) =>
      tone === "error"
        ? theme.palette.error.dark + "1f"
        : tone === "info"
          ? theme.palette.info.main + "14"
          : theme.palette.action.hover,
  };
}
