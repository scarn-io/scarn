"use client";

/**
 * The Runs list's scope header, shown when an `item:` or `schedule:` scopes
 * the list: its title and an optional subtitle.
 */

import { Box, Typography } from "@mui/material";
import { colors } from "@scarn/design-tokens";

export function RunsHeader({
  title,
  subtitle,
}: {
  title: string;
  subtitle?: string | undefined;
}) {
  return (
    <Box sx={{ mb: 2, minWidth: 0 }}>
      <Typography component="h1" sx={{ fontSize: 22, fontWeight: 600 }} noWrap>
        {title}
      </Typography>
      {subtitle ? (
        <Typography noWrap sx={{ fontSize: 14, color: colors.textMuted }}>
          {subtitle}
        </Typography>
      ) : null}
    </Box>
  );
}
