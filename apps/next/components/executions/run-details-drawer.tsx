"use client";

/**
 * The run page's Details drawer (`?details=run`): the run's overview, its
 * input, graph and lanes. Everything about one visit lives on the step page
 * instead: its Input & output and Artifacts tabs, and the step's `⋯` menu.
 */

import { Box, Drawer, IconButton, Stack, Typography } from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import type { ReactNode } from "react";

const DRAWER_WIDTH = 480;

export function RunDetailsDrawer({
  open,
  onClose,
  runOverview,
}: {
  open: boolean;
  onClose: () => void;
  /** The run's overview. */
  runOverview: ReactNode;
}) {
  return (
    <Drawer
      anchor="right"
      open={open}
      onClose={onClose}
      slotProps={{
        paper: {
          "aria-label": "Run details",
          sx: {
            width: { xs: "100%", md: DRAWER_WIDTH },
            backgroundColor: "background.default",
            backgroundImage: "none",
            borderLeft: 1,
            borderColor: "divider",
          },
        },
      }}
    >
      <Stack
        direction="row"
        alignItems="center"
        spacing={1}
        sx={{ px: 3, pt: 2.5, pb: 1 }}
      >
        <Typography variant="subtitle1" sx={{ fontWeight: 600, flex: 1 }}>
          Details
        </Typography>
        <IconButton size="small" onClick={onClose} aria-label="Close details">
          <CloseIcon fontSize="small" />
        </IconButton>
      </Stack>
      <Box sx={{ px: 3, py: 2, overflowY: "auto" }}>{runOverview}</Box>
    </Drawer>
  );
}
