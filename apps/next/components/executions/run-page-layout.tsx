"use client";

import { Alert, Box, CircularProgress, Typography } from "@mui/material";
import type { ReactNode, RefObject } from "react";
import { CONTENT_MAX_WIDTH } from "../theme-provider";
import { RUN_PAGE_ID } from "./page-focus";
import { StepDraftsProvider } from "./step-drafts";

/**
 * The run page's frame: the rail, and beside it the page's one scroller. It
 * stays mounted while the run is open, so it holds the steps' unsent drafts.
 */
export function RunPageLayout({
  rail,
  scrollRef,
  children,
}: {
  rail: ReactNode;
  scrollRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) {
  return (
    <Box
      sx={{
        flex: 1,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        backgroundColor: "background.default",
      }}
    >
      <Box
        sx={{
          width: "100%",
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          display: "flex",
        }}
      >
        {rail}
        <Box
          ref={scrollRef}
          component="section"
          id={RUN_PAGE_ID}
          tabIndex={-1}
          aria-label="Pipeline run"
          data-testid="run-page-scroll"
          sx={{
            outline: "none",
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            overflowY: "auto",
            overflowX: "hidden",
            display: "flex",
            flexDirection: "column",
          }}
        >
          <StepDraftsProvider>{children}</StepDraftsProvider>
        </Box>
      </Box>
    </Box>
  );
}

/** The page while the run loads, or when it could not be. */
export function RunPageUnavailable({
  loading,
  error,
}: {
  loading: boolean;
  error: string;
}) {
  if (loading) {
    return (
      <Box sx={{ flex: 1, display: "grid", placeItems: "center" }}>
        <CircularProgress />
      </Box>
    );
  }
  return (
    <Box sx={{ p: 4, maxWidth: CONTENT_MAX_WIDTH, mx: "auto", width: "100%" }}>
      <Alert severity="error">
        {error || "Pipeline execution could not be loaded."}
      </Alert>
    </Box>
  );
}

/** The run's overview in place of a step: none is selected, or it isn't in the run. */
export function RunOverviewPane({
  banner,
  missingNodeId,
  overview,
}: {
  banner: ReactNode;
  /** The selected node when the run has none by that id. */
  missingNodeId: string | null;
  overview: ReactNode;
}) {
  return (
    <Box
      sx={{
        flex: "1 0 auto",
        px: { xs: 1.5, md: 3 },
        py: { xs: 2, md: 3 },
      }}
    >
      {banner}
      {missingNodeId !== null ? (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
          No node <code>{missingNodeId}</code> exists in this run.
        </Typography>
      ) : null}
      <Box sx={{ mt: missingNodeId !== null ? 3 : 0 }}>{overview}</Box>
    </Box>
  );
}
