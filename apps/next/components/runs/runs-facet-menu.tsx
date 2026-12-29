"use client";

/**
 * One of the Runs list header's facet menus (GitHub's "Author ▾"): a
 * filterable list of a qualifier's values with their counts, check marks,
 * and checkboxes where the qualifier takes several values. Every option is
 * a link to the query with that value toggled, so the facets stay URL state.
 */

import { Box, InputBase, Popover, Typography } from "@mui/material";
import ArrowDropDownIcon from "@mui/icons-material/ArrowDropDown";
import CheckIcon from "@mui/icons-material/Check";
import { colors } from "@scarn/design-tokens";
import Link from "next/link";
import { useState } from "react";
import { runsQueryKeySpecOf } from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-query";
import {
  toggleValue,
  valuesOf,
  withValues,
} from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-query-edit";
import { useMenu } from "@/components/common/use-menu";
import { RUNS_POPOVER_SX } from "./runs-search-suggestions";

/** Menus with more options than this get a filter box. */
const FILTER_BOX_AFTER = 6;

export type RunsFacetOption = {
  /** The value written into the query. */
  value: string;
  /** Shown instead of `value`. */
  label?: string;
  hint?: string | undefined;
  /** Runs matching the query with this value instead of the facet's own; absent when unknown. */
  count?: number | undefined;
  /** Other query values that select this option, e.g. an id from an old link. */
  aliases?: readonly string[];
};

const lower = (value: string) => value.toLowerCase();

export function RunsFacetMenu({
  label,
  qualifier,
  query,
  options,
  hrefOf,
  align = "right",
}: {
  label: string;
  qualifier: string;
  query: string;
  options: readonly RunsFacetOption[];
  /** The list URL showing `query`. */
  hrefOf: (query: string) => string;
  align?: "left" | "right";
}) {
  const menu = useMenu();
  const [filter, setFilter] = useState("");
  const multi = runsQueryKeySpecOf(qualifier)?.multi ?? true;
  const selected = valuesOf(query, qualifier).map(lower);
  const isOn = (option: RunsFacetOption) =>
    [option.value, ...(option.aliases ?? [])].some((value) =>
      selected.includes(lower(value)),
    );
  const shown = options.filter((option) =>
    lower(option.label ?? option.value).includes(lower(filter)),
  );
  const active = selected.length > 0;
  const close = () => {
    menu.onClose();
    setFilter("");
  };
  const toggled = (option: RunsFacetOption) => {
    const current = valuesOf(query, qualifier);
    if (!isOn(option)) return toggleValue(query, qualifier, option.value);
    const names = new Set([option.value, ...(option.aliases ?? [])].map(lower));
    return withValues(
      query,
      qualifier,
      multi ? current.filter((value) => !names.has(lower(value))) : [],
    );
  };

  return (
    <>
      <Box
        component="button"
        type="button"
        onClick={menu.onOpen}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        data-testid="runs-facet-menu"
        sx={{
          display: "inline-flex",
          alignItems: "center",
          gap: 0.25,
          height: 28,
          pl: 1,
          pr: 0.5,
          border: 0,
          borderRadius: "6px",
          bgcolor: menu.open ? colors.bgHover : "transparent",
          font: "inherit",
          fontSize: 14,
          fontWeight: active ? 600 : 400,
          color: active ? colors.text : colors.textMuted,
          whiteSpace: "nowrap",
          cursor: "pointer",
          "&:hover": { bgcolor: colors.bgHover, color: colors.text },
        }}
      >
        {label}
        {active ? (
          <Box
            component="span"
            aria-label={`${String(selected.length)} selected`}
            sx={{
              ml: 0.5,
              px: 0.75,
              borderRadius: 99,
              fontSize: 12,
              lineHeight: "18px",
              bgcolor: colors.accentSubtle,
              color: colors.accentFg,
            }}
          >
            {selected.length}
          </Box>
        ) : null}
        <ArrowDropDownIcon sx={{ fontSize: 20 }} />
      </Box>
      <Popover
        open={menu.open}
        anchorEl={menu.anchorEl}
        onClose={close}
        anchorOrigin={{ vertical: "bottom", horizontal: align }}
        transformOrigin={{ vertical: "top", horizontal: align }}
        slotProps={{
          paper: { sx: { ...RUNS_POPOVER_SX, width: 300, mt: 0.75 } },
        }}
      >
        <Box
          sx={{ px: 2, pt: 1.5, pb: 1, display: "flex", alignItems: "center" }}
        >
          <Typography sx={{ fontSize: 14, fontWeight: 600, flex: 1 }}>
            Filter by {lower(label)}
          </Typography>
          {active ? (
            <Box
              component={Link}
              href={hrefOf(withValues(query, qualifier, []))}
              onClick={close}
              sx={{
                color: colors.accentFg,
                fontSize: 12,
                textDecoration: "none",
                "&:hover": { textDecoration: "underline" },
              }}
            >
              Clear
            </Box>
          ) : null}
        </Box>
        {options.length > FILTER_BOX_AFTER ? (
          <Box sx={{ px: 2, pb: 1 }}>
            <InputBase
              autoFocus
              fullWidth
              placeholder={`Filter ${lower(label)}`}
              inputProps={{ "aria-label": `Filter ${lower(label)}` }}
              value={filter}
              onChange={(event) => {
                setFilter(event.target.value);
              }}
              sx={{
                fontSize: 14,
                height: 32,
                px: 1.25,
                border: `1px solid ${colors.border}`,
                borderRadius: "6px",
                bgcolor: colors.bg,
                "&.Mui-focused": {
                  borderColor: colors.accentEmphasis,
                  outline: `1px solid ${colors.accentEmphasis}`,
                  outlineOffset: "-1px",
                },
              }}
            />
          </Box>
        ) : null}
        <Box
          role="menu"
          aria-label={label}
          sx={{
            maxHeight: 360,
            overflowY: "auto",
            py: 1,
            borderTop: `1px solid ${colors.borderMuted}`,
          }}
        >
          {shown.map((option) => (
            <FacetOptionLink
              key={option.value}
              option={option}
              on={isOn(option)}
              multi={multi}
              href={hrefOf(toggled(option))}
              onClick={multi ? undefined : close}
            />
          ))}
          {shown.length === 0 ? (
            <Typography
              sx={{ px: 2, py: 1, fontSize: 14, color: colors.textMuted }}
            >
              Nothing matches.
            </Typography>
          ) : null}
        </Box>
      </Popover>
    </>
  );
}

function FacetOptionLink({
  option,
  on,
  multi,
  href,
  onClick,
}: {
  option: RunsFacetOption;
  on: boolean;
  multi: boolean;
  href: string;
  onClick: (() => void) | undefined;
}) {
  const { count } = option;
  return (
    <Box
      component={Link}
      href={href}
      scroll={false}
      role="menuitemcheckbox"
      aria-checked={on}
      onClick={onClick}
      data-testid="runs-facet-option"
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 1,
        mx: 1,
        px: 1,
        py: 0.75,
        borderRadius: "6px",
        color: count === 0 && !on ? colors.textDim : colors.text,
        fontSize: 14,
        textDecoration: "none",
        "&:hover": { bgcolor: colors.bgHover },
      }}
    >
      <Box
        sx={{
          width: 16,
          height: 16,
          flexShrink: 0,
          display: "grid",
          placeItems: "center",
          borderRadius: multi ? "4px" : 99,
          border: multi
            ? `1px solid ${on ? colors.accentEmphasis : colors.borderStrong}`
            : 0,
          bgcolor: multi && on ? colors.accentEmphasis : "transparent",
        }}
      >
        {on ? (
          <CheckIcon
            sx={{
              fontSize: multi ? 12 : 16,
              color: multi ? "#fff" : colors.text,
            }}
          />
        ) : null}
      </Box>
      <Box
        sx={{
          flex: 1,
          minWidth: 0,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {option.label ?? option.value}
        {option.hint ? (
          <Box
            component="span"
            sx={{ ml: 0.75, fontSize: 12, color: colors.textMuted }}
          >
            {option.hint}
          </Box>
        ) : null}
      </Box>
      {count !== undefined ? (
        <Box
          component="span"
          data-testid="runs-facet-count"
          sx={{ fontSize: 12, color: colors.textMuted }}
        >
          {count.toLocaleString("en-US")}
        </Box>
      ) : null}
    </Box>
  );
}
