"use client";

/**
 * The `Views ▾` button joined to the left edge of the Runs search box: a
 * fixed list of queries worth one click.
 */

import { Box, ButtonBase, Popover, Typography } from "@mui/material";
import ArrowDropDownIcon from "@mui/icons-material/ArrowDropDown";
import { colors } from "@scarn/design-tokens";
import Link from "next/link";
import { useMenu } from "@/components/common/use-menu";
import { RUNS_POPOVER_SX } from "./runs-search-suggestions";

export const RUNS_VIEWS: readonly { name: string; query: string }[] = [
  { name: "Needs you", query: "is:needs-you" },
  { name: "In progress", query: "is:in-progress" },
  { name: "Everything active", query: "is:needs-you,in-progress" },
  { name: "Started by you", query: "by:@me" },
  { name: "Failed this week", query: "status:failed updated:7d" },
  { name: "All runs", query: "" },
];

export function RunsViewsMenu({
  query,
  hrefOf,
}: {
  query: string;
  /** The list URL showing `query`. */
  hrefOf: (query: string) => string;
}) {
  const menu = useMenu();
  return (
    <>
      <ButtonBase
        onClick={menu.onOpen}
        aria-haspopup="true"
        aria-expanded={menu.open}
        sx={{
          gap: 0.25,
          pl: 1.5,
          pr: 0.75,
          borderRight: `1px solid ${colors.border}`,
          borderRadius: "6px 0 0 6px",
          bgcolor: colors.bgElev,
          color: colors.text,
          fontSize: 14,
          fontWeight: 500,
          "&:hover": { bgcolor: colors.bgHover },
        }}
      >
        Views
        <ArrowDropDownIcon sx={{ fontSize: 20, color: colors.textMuted }} />
      </ButtonBase>
      <Popover
        open={menu.open}
        anchorEl={menu.anchorEl}
        onClose={menu.onClose}
        anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
        slotProps={{
          paper: { sx: { ...RUNS_POPOVER_SX, width: 340, mt: 0.75, py: 0.75 } },
        }}
      >
        <Typography
          sx={{
            px: 2,
            pt: 0.5,
            pb: 1,
            fontSize: 12,
            fontWeight: 600,
            color: colors.textMuted,
          }}
        >
          Saved views
        </Typography>
        <Box component="nav" aria-label="Saved views">
          {RUNS_VIEWS.map((view) => {
            const current = view.query === query.trim();
            return (
              <Box
                key={view.name}
                component={Link}
                href={hrefOf(view.query)}
                onClick={menu.onClose}
                aria-current={current ? "page" : undefined}
                sx={{
                  display: "block",
                  mx: 1,
                  px: 1,
                  py: 0.75,
                  borderRadius: "6px",
                  bgcolor: current ? colors.bgHover : "transparent",
                  color: colors.text,
                  textDecoration: "none",
                  "&:hover": { bgcolor: colors.bgHover },
                }}
              >
                <Typography
                  sx={{ fontSize: 14, fontWeight: current ? 600 : 400 }}
                >
                  {view.name}
                </Typography>
                <Typography
                  sx={{ fontSize: 12, color: colors.textMuted }}
                  noWrap
                >
                  {view.query || "No filters"}
                </Typography>
              </Box>
            );
          })}
        </Box>
      </Popover>
    </>
  );
}
