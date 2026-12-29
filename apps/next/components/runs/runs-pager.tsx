"use client";

/** The Runs list's footer: Previous / Next with the rows' range, and the ProTip. */

import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import { Box, Typography } from "@mui/material";
import { colors } from "@scarn/design-tokens";
import type { ReactNode } from "react";
import type { RunsPaging } from "./runs-paging";

function PageButton({
  children,
  disabled,
  onClick,
}: {
  children: ReactNode;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <Box
      component="button"
      type="button"
      disabled={disabled}
      onClick={onClick}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: 0.25,
        minWidth: 32,
        height: 32,
        px: 1,
        justifyContent: "center",
        border: 0,
        borderRadius: "6px",
        bgcolor: "transparent",
        color: disabled ? colors.textDim : colors.accentFg,
        font: "inherit",
        fontSize: 14,
        cursor: disabled ? "default" : "pointer",
        "&:hover": disabled ? undefined : { bgcolor: colors.bgHover },
      }}
    >
      {children}
    </Box>
  );
}

const formatNumber = (n: number) => n.toLocaleString("en-US");

/** "1–25 of 201"; just "of 201" when the page's place in the list is unknown. */
export function runsRangeLabel(
  start: number | null,
  shown: number,
  total: number,
): string {
  if (start === null || shown === 0)
    return `${formatNumber(shown)} of ${formatNumber(total)}`;
  const end = start + shown - 1;
  return `${formatNumber(start)}–${formatNumber(end)} of ${formatNumber(total)}`;
}

export function RunsPager({
  paging,
  shown,
  total,
}: {
  paging: RunsPaging;
  shown: number;
  total: number;
}) {
  return (
    <Box
      component="nav"
      aria-label="Pagination"
      sx={{
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
        gap: 1,
        mt: 2,
      }}
    >
      <PageButton disabled={!paging.hasPrevious} onClick={paging.onPrevious}>
        <ChevronLeftIcon sx={{ fontSize: 18 }} />
        Previous
      </PageButton>
      <Typography
        data-testid="runs-range"
        sx={{ fontSize: 14, color: colors.textMuted }}
      >
        {runsRangeLabel(paging.start, shown, total)}
      </Typography>
      <PageButton disabled={!paging.hasNext} onClick={paging.onNext}>
        Next
        <ChevronRightIcon sx={{ fontSize: 18 }} />
      </PageButton>
    </Box>
  );
}

export function RunsProTip() {
  return (
    <Typography
      data-testid="runs-protip"
      sx={{
        textAlign: "center",
        fontSize: 14,
        color: colors.textMuted,
        mt: 3,
        mb: 12,
      }}
    >
      <Box component="span" sx={{ fontWeight: 600, color: colors.text }}>
        ProTip!
      </Box>{" "}
      Type{" "}
      <Box
        component="kbd"
        sx={{
          px: 0.6,
          py: 0.1,
          fontFamily: "var(--font-mono)",
          fontSize: 12,
          border: `1px solid ${colors.border}`,
          borderBottomWidth: 2,
          borderRadius: "6px",
          bgcolor: colors.bgElev,
        }}
      >
        /
      </Box>{" "}
      to search, or click any pipeline, work item or name on a run to filter by
      it.
    </Typography>
  );
}
