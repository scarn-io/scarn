"use client";

/** The dropdown under the Runs search box: completions, then "Search for …". */

import { Box, Paper, Popper, Typography } from "@mui/material";
import KeyboardReturnIcon from "@mui/icons-material/KeyboardReturn";
import { colors } from "@scarn/design-tokens";
import type { RunsQuerySuggestion } from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-query-edit";

export const RUNS_SEARCH_FONT = {
  fontFamily: "var(--font-sans)",
  fontSize: 14,
  letterSpacing: 0,
} as const;

export const RUNS_POPOVER_SX = {
  border: `1px solid ${colors.border}`,
  borderRadius: "12px",
  bgcolor: colors.bgElev,
  backgroundImage: "none",
  boxShadow: "0 8px 24px rgba(1,4,9,0.75)",
} as const;

export function RunsSearchSuggestions({
  open,
  anchor,
  heading,
  items,
  active,
  pending,
  onHover,
  onChoose,
  onApply,
}: {
  open: boolean;
  anchor: HTMLElement | null;
  heading: string;
  items: RunsQuerySuggestion[];
  active: number;
  /** The typed query when it differs from the applied one. */
  pending: string | null;
  onHover: (index: number) => void;
  onChoose: (index: number) => void;
  onApply: () => void;
}) {
  return (
    <Popper
      open={open && anchor !== null && (items.length > 0 || pending !== null)}
      anchorEl={anchor}
      placement="bottom-start"
      style={{ zIndex: 1300, width: anchor?.offsetWidth }}
    >
      <Paper
        elevation={0}
        onMouseDown={(event) => {
          event.preventDefault();
        }}
        sx={{ ...RUNS_POPOVER_SX, mt: 0.75, overflow: "hidden" }}
      >
        {items.length > 0 ? (
          <Box
            sx={{ maxHeight: 360, overflowY: "auto", py: 1 }}
            role="listbox"
            aria-label={heading}
          >
            <Typography
              sx={{
                px: 2,
                pt: 0.25,
                pb: 0.75,
                fontSize: 12,
                fontWeight: 600,
                color: colors.textMuted,
              }}
            >
              {heading}
            </Typography>
            {items.map((item, index) => (
              <SuggestionRow
                key={item.label}
                item={item}
                active={index === active}
                onHover={() => {
                  onHover(index);
                }}
                onChoose={() => {
                  onChoose(index);
                }}
              />
            ))}
          </Box>
        ) : null}
        {pending !== null ? (
          <Box
            onClick={onApply}
            sx={{
              display: "flex",
              alignItems: "center",
              gap: 1,
              px: 2,
              py: 1,
              fontSize: 13,
              color: colors.textMuted,
              borderTop: items.length > 0 ? `1px solid ${colors.border}` : 0,
              cursor: "pointer",
              "&:hover": { bgcolor: colors.bgHover },
            }}
          >
            <KeyboardReturnIcon sx={{ fontSize: 14 }} />
            Search for{" "}
            <Box component="span" sx={RUNS_SEARCH_FONT}>
              {pending || "everything"}
            </Box>
          </Box>
        ) : null}
      </Paper>
    </Popper>
  );
}

function SuggestionRow({
  item,
  active,
  onHover,
  onChoose,
}: {
  item: RunsQuerySuggestion;
  active: boolean;
  onHover: () => void;
  onChoose: () => void;
}) {
  return (
    <Box
      role="option"
      aria-selected={active}
      onMouseEnter={onHover}
      onClick={onChoose}
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 1.5,
        mx: 1,
        px: 1,
        py: 0.75,
        borderRadius: "6px",
        cursor: "pointer",
        position: "relative",
        bgcolor: active ? colors.bgHover : "transparent",
        "&::before": active
          ? {
              content: '""',
              position: "absolute",
              left: -8,
              top: 4,
              bottom: 4,
              width: 4,
              borderRadius: "6px",
              bgcolor: colors.accentEmphasis,
            }
          : undefined,
      }}
    >
      <Box
        component="span"
        sx={{
          ...RUNS_SEARCH_FONT,
          color: item.kind === "key" ? colors.accentFg : colors.text,
        }}
      >
        {item.label}
      </Box>
      {item.hint ? (
        <Box
          component="span"
          sx={{ fontSize: 12, color: colors.textMuted, ml: "auto" }}
        >
          {item.hint}
        </Box>
      ) : null}
    </Box>
  );
}
