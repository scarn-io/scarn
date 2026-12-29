"use client";

/** The "?" panel under the Runs search box: examples and every qualifier. */

import { Box, IconButton, Typography } from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { colors } from "@scarn/design-tokens";
import { RUNS_QUERY_KEYS } from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-query";

const MONO = { fontFamily: "var(--font-mono)", fontSize: 12.5 } as const;

const EXAMPLES: [string, string][] = [
  ["is:in-progress", "Running, queued, or waiting on someone else"],
  ["is:needs-you", "Waiting on you — never counted as in progress"],
  ["by:@me", "Runs you started"],
  ['pipeline:"Ship it",Triage', "Either pipeline (comma = OR)"],
  ['-by:"Triage new issues"', "Leading - excludes"],
  ["updated:>2026-12-20", "Dates: today, 24h, 7d, >date, <date"],
  ["status:failed outcome:CI_FAILED", "Exact status and error code"],
  ["no:item", "Runs without a work item"],
  ["sort:created-asc", "Oldest first"],
];

export function RunsSyntaxHelp({ onClose }: { onClose: () => void }) {
  return (
    <Box
      role="region"
      aria-label="Search syntax"
      sx={{
        mt: 1,
        p: 2,
        border: `1px solid ${colors.border}`,
        borderRadius: "6px",
        bgcolor: colors.bgElev,
        position: "relative",
      }}
    >
      <IconButton
        size="small"
        onClick={onClose}
        sx={{ position: "absolute", top: 6, right: 6 }}
        aria-label="Close help"
      >
        <CloseIcon sx={{ fontSize: 16 }} />
      </IconButton>
      <Typography sx={{ fontWeight: 600, fontSize: 13, mb: 1 }}>
        Search syntax
      </Typography>
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: { xs: "1fr", md: "auto 1fr" },
          columnGap: 3,
          rowGap: 0.5,
        }}
      >
        {EXAMPLES.map(([code, help]) => (
          <Box key={code} sx={{ display: "contents" }}>
            <Box sx={{ ...MONO, color: colors.accentFg }}>{code}</Box>
            <Box sx={{ fontSize: 12.5, color: "text.secondary" }}>{help}</Box>
          </Box>
        ))}
      </Box>
      <Typography sx={{ mt: 1.5, fontSize: 12, color: "text.disabled" }}>
        Qualifiers: {RUNS_QUERY_KEYS.map((spec) => `${spec.key}:`).join("  ")}.
        Press <b>/</b> anywhere to focus search.
      </Typography>
    </Box>
  );
}
