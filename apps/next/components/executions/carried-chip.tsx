"use client";

import { Box } from "@mui/material";

/** Marks a step the shown attempt kept from attempt `from`. */
export function CarriedChip({ from }: { from: number }) {
  return (
    <Box
      component="span"
      title={`This step didn't run again: its result is from attempt #${String(from)}`}
      sx={{
        display: "inline-block",
        px: 0.75,
        borderRadius: 1,
        border: 1,
        borderColor: "divider",
        color: "text.secondary",
        fontSize: 11,
        lineHeight: 1.5,
        whiteSpace: "nowrap",
      }}
    >
      from attempt #{from}
    </Box>
  );
}
