"use client";

/**
 * The Runs query box, in the style of GitHub Issues search: qualifiers are
 * highlighted as you type, a dropdown completes qualifier names and then
 * values, Enter applies the query, `/` focuses it from anywhere, and the
 * parts the API ignored are underlined and listed below it.
 */

import { Box, IconButton, Tooltip, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import CloseIcon from "@mui/icons-material/Close";
import HelpOutlineIcon from "@mui/icons-material/HelpOutline";
import SearchIcon from "@mui/icons-material/Search";
import { colors } from "@scarn/design-tokens";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  tokenizeRunsQuery,
  type RunsQueryVocabulary,
} from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-query";
import { suggestRunsQuery } from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-query-edit";
import {
  RUNS_SEARCH_FONT,
  RunsSearchSuggestions,
} from "./runs-search-suggestions";
import { RunsSyntaxHelp } from "./runs-syntax-help";

function Highlighted({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let at = 0;
  for (const token of tokenizeRunsQuery(text)) {
    if (token.start > at) parts.push(text.slice(at, token.start));
    if (token.key === null) {
      parts.push(<span key={token.start}>{token.raw}</span>);
    } else {
      const colon = token.raw.indexOf(":");
      parts.push(
        <Box
          component="span"
          key={token.start}
          data-testid="runs-query-token"
          data-invalid={token.valid ? undefined : "true"}
          title={token.problem}
          sx={
            token.valid
              ? undefined
              : {
                  textDecoration: "underline wavy",
                  textDecorationColor: colors.dangerFg,
                }
          }
        >
          <Box
            component="span"
            sx={{ color: token.valid ? colors.accentFg : colors.dangerFg }}
          >
            {token.raw.slice(0, colon + 1)}
          </Box>
          <Box component="span" sx={{ color: "text.primary" }}>
            {token.raw.slice(colon + 1)}
          </Box>
        </Box>,
      );
    }
    at = token.end;
  }
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}

const isTyping = (el: Element | null) =>
  el instanceof HTMLInputElement ||
  el instanceof HTMLTextAreaElement ||
  (el instanceof HTMLElement && el.isContentEditable);

/** Focuses `input` when `/` is pressed outside any text field. */
function useSlashToFocus(input: React.RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || isTyping(document.activeElement)) return;
      event.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [input]);
}

export type RunsSearchBarProps = {
  /** The applied query, i.e. the URL's `q`. */
  value: string;
  /** Applies a query; called on Enter, a clear, or "Search for …". */
  onSubmit: (query: string) => void;
  /** What the API said it ignored in `value`. */
  problems?: readonly string[];
  /** Real values to suggest: pipelines, people, outcomes… */
  vocabulary?: RunsQueryVocabulary;
  /** Sits joined to the left edge, e.g. the views menu. */
  leading?: ReactNode;
  placeholder?: string;
};

export function RunsSearchBar({
  value,
  onSubmit,
  problems = [],
  vocabulary,
  leading,
  placeholder = "Search runs",
}: RunsSearchBarProps) {
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  const [caret, setCaret] = useState(0);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [helpOpen, setHelpOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);

  if (value !== seen) {
    setSeen(value);
    setText(value);
  }

  useSlashToFocus(inputRef);

  const syncScroll = () => {
    if (mirrorRef.current && inputRef.current) {
      mirrorRef.current.scrollLeft = inputRef.current.scrollLeft;
    }
  };

  const { heading, items } = suggestRunsQuery(text, caret, vocabulary);
  const dirty = text.trim() !== value.trim();

  const apply = (query: string) => {
    onSubmit(query.trim());
    setOpen(false);
    setActive(-1);
  };

  const choose = (index: number) => {
    const item = items[index];
    if (!item) return;
    setText(item.next);
    setCaret(item.caret);
    setActive(-1);
    requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      input.setSelectionRange(item.caret, item.caret);
      syncScroll();
    });
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setActive((index) => Math.min(items.length - 1, index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => Math.max(-1, index - 1));
    } else if (event.key === "Tab" && open && items.length > 0) {
      event.preventDefault();
      choose(Math.max(0, active));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (open && active >= 0) choose(active);
      else apply(text);
    } else if (event.key === "Escape") {
      if (open) setOpen(false);
      else {
        setText(value);
        inputRef.current?.blur();
      }
    }
  };

  return (
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Box
        ref={setAnchor}
        sx={{
          display: "flex",
          alignItems: "stretch",
          height: 32,
          border: `1px solid ${problems.length > 0 ? colors.dangerFg : colors.border}`,
          borderRadius: "6px",
          bgcolor: colors.bg,
          "&:focus-within": {
            borderColor: colors.accentEmphasis,
            outline: `1px solid ${colors.accentEmphasis}`,
            outlineOffset: "-1px",
          },
        }}
      >
        {leading}
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            pl: 1.25,
            color: colors.textMuted,
          }}
        >
          <SearchIcon sx={{ fontSize: 16 }} />
        </Box>
        <Box sx={{ position: "relative", flex: 1, minWidth: 0 }}>
          <Box
            ref={mirrorRef}
            aria-hidden
            data-testid="runs-query-highlight"
            sx={{
              ...RUNS_SEARCH_FONT,
              position: "absolute",
              inset: 0,
              px: 1,
              display: "flex",
              alignItems: "center",
              whiteSpace: "pre",
              overflow: "hidden",
              color: "text.primary",
              pointerEvents: "none",
            }}
          >
            {text ? (
              <span>
                <Highlighted text={text} />
              </span>
            ) : (
              <Box component="span" sx={{ color: colors.textDim }}>
                {placeholder}
              </Box>
            )}
          </Box>
          <Box
            component="input"
            ref={inputRef}
            value={text}
            spellCheck={false}
            autoComplete="off"
            aria-label="Search runs"
            aria-invalid={problems.length > 0 ? true : undefined}
            role="combobox"
            aria-expanded={open}
            onChange={(event: React.ChangeEvent<HTMLInputElement>) => {
              setText(event.target.value);
              setCaret(
                event.target.selectionStart ?? event.target.value.length,
              );
              setOpen(true);
              setActive(-1);
              syncScroll();
            }}
            onSelect={(event: React.SyntheticEvent<HTMLInputElement>) => {
              setCaret(event.currentTarget.selectionStart ?? 0);
              syncScroll();
            }}
            onScroll={syncScroll}
            onFocus={() => {
              setOpen(true);
            }}
            onBlur={() => {
              setOpen(false);
            }}
            onKeyDown={onKeyDown}
            sx={{
              ...RUNS_SEARCH_FONT,
              position: "absolute",
              inset: 0,
              width: "100%",
              px: 1,
              border: 0,
              outline: 0,
              bgcolor: "transparent",
              color: "transparent",
              caretColor: (theme) => theme.palette.text.primary,
              "&::selection": {
                bgcolor: (theme) => alpha(theme.palette.primary.main, 0.35),
                color: "transparent",
              },
            }}
          />
        </Box>
        {text ? (
          <IconButton
            size="small"
            aria-label="Clear search"
            onClick={() => {
              setText("");
              apply("");
            }}
            sx={{
              alignSelf: "center",
              mr: 0.25,
              p: 0.5,
              color: colors.textMuted,
              borderRadius: "6px",
            }}
          >
            <CloseIcon sx={{ fontSize: 16 }} />
          </IconButton>
        ) : null}
        <Tooltip title="Search syntax">
          <IconButton
            size="small"
            aria-label="Search syntax"
            aria-expanded={helpOpen}
            onClick={() => {
              setHelpOpen((was) => !was);
            }}
            sx={{
              alignSelf: "center",
              mr: 0.5,
              p: 0.5,
              color: colors.textMuted,
              borderRadius: "6px",
            }}
          >
            <HelpOutlineIcon sx={{ fontSize: 16 }} />
          </IconButton>
        </Tooltip>
      </Box>

      {problems.length > 0 ? (
        <Typography
          role="alert"
          data-testid="runs-query-problems"
          sx={{ mt: 0.75, fontSize: 12.5, color: colors.dangerFg }}
        >
          {problems.join(" · ")} — those parts are ignored.
        </Typography>
      ) : null}

      {helpOpen ? (
        <RunsSyntaxHelp
          onClose={() => {
            setHelpOpen(false);
          }}
        />
      ) : null}

      <RunsSearchSuggestions
        open={open}
        anchor={anchor}
        heading={heading}
        items={items}
        active={active}
        pending={dirty ? text.trim() : null}
        onHover={setActive}
        onChoose={choose}
        onApply={() => {
          apply(text);
        }}
      />
    </Box>
  );
}
