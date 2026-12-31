"use client";

import { Box, ButtonBase, Stack, Typography } from "@mui/material";
import type { ReactNode } from "react";
import { CarriedChip } from "./carried-chip";
import { Elapsed } from "./elapsed";
import type { visitTiming } from "./visit-labels";
import type { VisitDisplayStatus } from "./visit-status";

/** The pieces of one run-rail row: the button, its text, its duration. */

export type RowTiming = ReturnType<typeof visitTiming>;

const LOUD_COLOR: Partial<Record<VisitDisplayStatus, string>> = {
  waiting: "warning.main",
  failed: "error.main",
  timeout: "error.main",
  abandoned: "warning.main",
};

export function RowDuration({
  timing,
  running,
}: {
  timing: RowTiming;
  running: boolean;
}) {
  return (
    <Typography
      component="span"
      variant="caption"
      color="text.secondary"
      sx={{ fontFamily: "var(--font-mono)", whiteSpace: "nowrap" }}
    >
      {timing ? (
        <Elapsed
          startedAt={timing.startedAt}
          completedAt={timing.completedAt}
          isRunning={running}
        />
      ) : null}
    </Typography>
  );
}

/** A rail row, selected in the primary sidebar's look (navigation rule 8). */
export function RowButton({
  active,
  indent,
  dimmed,
  onSelect,
  onHover,
  children,
}: {
  active: boolean;
  indent: number;
  dimmed: boolean;
  onSelect: () => void;
  onHover: (hovering: boolean) => void;
  children: ReactNode;
}) {
  return (
    <ButtonBase
      onClick={onSelect}
      onMouseEnter={() => {
        onHover(true);
      }}
      onMouseLeave={() => {
        onHover(false);
      }}
      aria-current={active ? "step" : undefined}
      sx={{
        flex: 1,
        minWidth: 0,
        display: "grid",
        gridTemplateColumns: "22px minmax(0, 1fr) auto",
        columnGap: 1,
        alignItems: "start",
        textAlign: "left",
        pl: indent,
        pr: 1,
        py: 0.75,
        borderRadius: 1.5,
        opacity: dimmed ? 0.55 : 1,
        color: active ? "var(--color-text)" : "text.primary",
        bgcolor: active ? "var(--color-bg-hover)" : "transparent",
        "&:hover": { bgcolor: "var(--color-bg-hover)" },
        "&.Mui-focusVisible": {
          outline: "2px solid",
          outlineColor: "primary.main",
          outlineOffset: -2,
        },
      }}
    >
      {children}
    </ButtonBase>
  );
}

export function RowText({
  label,
  note,
  status,
  mono,
  struck,
  carriedFrom,
}: {
  label: ReactNode;
  note: string;
  status: VisitDisplayStatus;
  mono: boolean;
  struck: boolean;
  /** The earlier attempt the row was carried from, if it was. */
  carriedFrom: number | null;
}) {
  const loudColor = LOUD_COLOR[status];
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography
        component="div"
        variant="body2"
        sx={{
          fontFamily: mono ? "var(--font-mono)" : undefined,
          fontSize: mono ? 12.5 : 13.5,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
          textDecoration: struck ? "line-through" : "none",
        }}
      >
        {label}
      </Typography>
      <Stack direction="row" alignItems="center" spacing={0.75}>
        <Typography
          component="div"
          variant="caption"
          sx={{
            color: loudColor ?? "text.secondary",
            display: "block",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {note}
        </Typography>
        {carriedFrom !== null ? <CarriedChip from={carriedFrom} /> : null}
      </Stack>
    </Box>
  );
}
