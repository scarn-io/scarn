"use client";

import { Tooltip, Typography } from "@mui/material";

export const machineOverridesText = (count: number): string =>
  count === 1
    ? "1 machine uses its own key"
    : `${String(count)} machines use their own key`;

export const machineOverridesHelp = (label: string): string =>
  `These machines call ${label} directly with keys in their .scarn/.env, skipping this project's connection.`;

/**
 * "N machines use their own key": how many of the project's machines
 * override a connector with keys from their `.scarn/.env`. Renders nothing
 * when none do.
 */
export function MachineOverridesNote({
  label,
  count,
}: {
  label: string;
  count: number;
}) {
  if (count <= 0) return null;
  return (
    <Tooltip title={machineOverridesHelp(label)} describeChild>
      <Typography
        variant="body2"
        color="text.secondary"
        sx={{ alignSelf: "flex-start" }}
        tabIndex={0}
      >
        {machineOverridesText(count)}
      </Typography>
    </Tooltip>
  );
}
