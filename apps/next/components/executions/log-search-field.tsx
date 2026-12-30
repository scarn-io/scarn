"use client";

/**
 * The Logs toolbar's search box: "3 of 12" with up/down, Enter/Shift+Enter
 * to step through matches and Escape to clear, plus {@link useFindShortcut}
 * for ⌘F/Ctrl+F.
 */

import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import KeyboardArrowUpIcon from "@mui/icons-material/KeyboardArrowUp";
import SearchIcon from "@mui/icons-material/Search";
import {
  IconButton,
  InputAdornment,
  InputBase,
  Stack,
  Typography,
} from "@mui/material";
import { useEffect, type RefObject } from "react";
import { logSearchNeedle } from "./log-lines";

export function LogSearchField({
  inputRef,
  query,
  onQueryChange,
  onStep,
  matchCount,
  currentMatch,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  query: string;
  onQueryChange: (query: string) => void;
  /** Moves to the next (`1`) or previous (`-1`) match. */
  onStep: (delta: 1 | -1) => void;
  matchCount: number;
  /** The current match, 1-based; `0` before moving to one. */
  currentMatch: number;
}) {
  const searching = logSearchNeedle(query) !== "";
  return (
    <InputBase
      inputRef={inputRef}
      placeholder="Search logs"
      value={query}
      onChange={(event) => {
        onQueryChange(event.target.value);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          onStep(event.shiftKey ? -1 : 1);
        } else if (event.key === "Escape" && query) {
          event.preventDefault();
          onQueryChange("");
        }
      }}
      inputProps={{ "aria-label": "Search logs" }}
      startAdornment={
        <InputAdornment position="start">
          <SearchIcon sx={{ fontSize: 16 }} />
        </InputAdornment>
      }
      endAdornment={
        searching ? (
          <Stack direction="row" alignItems="center" sx={{ ml: 0.5 }}>
            <Typography
              variant="caption"
              aria-live="polite"
              data-testid="log-search-count"
              sx={{ color: "text.secondary", whiteSpace: "nowrap", mr: 0.5 }}
            >
              {matchCount === 0
                ? "No matches"
                : currentMatch === 0
                  ? `${String(matchCount)} ${matchCount === 1 ? "match" : "matches"}`
                  : `${String(currentMatch)} of ${String(matchCount)}`}
            </Typography>
            <IconButton
              size="small"
              aria-label="Previous match"
              disabled={matchCount === 0}
              onClick={() => {
                onStep(-1);
              }}
              sx={{ p: 0.25 }}
            >
              <KeyboardArrowUpIcon sx={{ fontSize: 18 }} />
            </IconButton>
            <IconButton
              size="small"
              aria-label="Next match"
              disabled={matchCount === 0}
              onClick={() => {
                onStep(1);
              }}
              sx={{ p: 0.25 }}
            >
              <KeyboardArrowDownIcon sx={{ fontSize: 18 }} />
            </IconButton>
          </Stack>
        ) : null
      }
      sx={{
        width: { xs: "100%", md: 300 },
        fontSize: 13,
        px: 1,
        py: 0.25,
        border: 1,
        borderColor: "divider",
        borderRadius: 1.5,
        backgroundColor: "background.default",
      }}
    />
  );
}

function isTextEntry(target: EventTarget): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA")
  );
}

/**
 * ⌘F/Ctrl+F focuses `searchRef` while the Logs view has the focus: nothing
 * is focused, or the focus is in the view (`rootRef`) or in the page
 * scroller it flows in (the tab bar included), and not in another text field
 * there. Elsewhere the browser's own find runs.
 */
export function useFindShortcut(
  searchRef: RefObject<HTMLInputElement | null>,
  rootRef: RefObject<HTMLElement | null>,
  scrollRef: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    const owns = (target: EventTarget | null) => {
      if (!(target instanceof Node)) return true;
      if (target === document.body || target === document.documentElement) {
        return true;
      }
      if (rootRef.current?.contains(target)) return true;
      if (!scrollRef.current?.contains(target)) return false;
      return !isTextEntry(target);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "f" || !(event.metaKey || event.ctrlKey)) return;
      if (event.altKey || event.shiftKey || !owns(event.target)) return;
      event.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [searchRef, rootRef, scrollRef]);
}
