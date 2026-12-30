"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Box, Chip, Typography } from "@mui/material";
import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import type { LogLineContract } from "@scarn/api/frontend-contracts";
import type { TaskRunLogsData } from "./use-task-run-logs";
import {
  centerRow,
  clearLineHash,
  logLineId,
  logSearchNeedle,
  parseLogLineHash,
  writeHash,
  type LogScrollTarget,
} from "./log-lines";
import { LogRow } from "./log-row";
import { useFollowScroll } from "./use-follow-scroll";

/**
 * Filter applied to the raw log feed. `all` shows every stream (including the
 * structured `conversation` stream as the raw JSON it is persisted as); `worker`
 * and `ai-server` show a single source.
 */
export type LogStreamFilter = "all" | "worker" | "ai-server";

/** The lines `filter` shows. */
export function filterLogLines(
  lines: LogLineContract[],
  filter: LogStreamFilter,
): LogLineContract[] {
  // `all` shows every stream verbatim, including the structured
  // `conversation` stream as the raw JSON it is persisted as.
  if (filter === "all") return lines;
  return lines.filter((line) => line.stream === filter);
}

/**
 * Live, auto-scrolling, timestamped log lines for a task. Tails the server
 * feed while the step is active and shows the durable archive once complete.
 * The lines flow inside the caller's `scrollRef` container, which follows new
 * lines while pinned to its bottom (`useFollowScroll`); the "N new lines" chip
 * sticks to that container's bottom edge.
 *
 * Each row has the id `L{n}` (numbers count the filtered lines) and its
 * number links to `#L{n}`, like GitHub: clicking it writes the hash (the
 * page's `?filter=` already names the filter the number counts in), and a
 * `#L{n}` present on load scrolls to that line once it has arrived. `query`
 * highlights its matches; `activeLine` marks the current one; `scrollTarget`
 * brings a line into view. Moving to a line, by any of these, stops follow.
 */
export function LogViewer({
  logs,
  active,
  filter,
  showTimestamps = false,
  scrollRef,
  query = "",
  activeLine = null,
  scrollTarget = null,
}: {
  logs: TaskRunLogsData;
  active: boolean;
  filter: LogStreamFilter;
  showTimestamps?: boolean;
  /** The scroll container the log body flows in; auto-tail follows it. */
  scrollRef: RefObject<HTMLElement | null>;
  /** Search text whose matches are highlighted. */
  query?: string;
  /** The current search match or error, marked more strongly. */
  activeLine?: number | null;
  /** Brings a line into view and stops follow. */
  scrollTarget?: LogScrollTarget | null;
}) {
  const { lines, loading, complete, error } = logs;
  const needle = logSearchNeedle(query);

  const visibleLines = useMemo(
    () => filterLogLines(lines, filter),
    [lines, filter],
  );

  const { unseen, jumpToLatest, unpin } = useFollowScroll(
    scrollRef,
    visibleLines.length,
    { initiallyPinned: active },
  );

  const [linkedLine, setLinkedLine] = useState<number | null>(null);
  const [hashLine, setHashLine] = useState(() =>
    typeof window === "undefined"
      ? null
      : parseLogLineHash(window.location.hash),
  );
  const hashHandledRef = useRef(false);
  useEffect(() => {
    const onHashChange = () => {
      hashHandledRef.current = false;
      setHashLine(parseLogLineHash(window.location.hash));
    };
    window.addEventListener("hashchange", onHashChange);
    return () => {
      window.removeEventListener("hashchange", onHashChange);
    };
  }, []);

  const scrollToLine = useCallback(
    (lineNumber: number) => {
      const scroller = scrollRef.current;
      const row = scroller?.querySelector<HTMLElement>(
        `#${logLineId(lineNumber)}`,
      );
      unpin();
      if (scroller && row) centerRow(scroller, row);
    },
    [scrollRef, unpin],
  );

  // A passive effect, so it runs after the step page's layout effect that
  // resets the scroll on a tab or run change: the hash wins.
  useEffect(() => {
    if (hashHandledRef.current || hashLine === null) return;
    if (visibleLines.length < hashLine) {
      if (complete || (error && !loading)) hashHandledRef.current = true;
      return;
    }
    hashHandledRef.current = true;
    setLinkedLine(hashLine);
    scrollToLine(hashLine);
  }, [hashLine, visibleLines.length, complete, error, loading, scrollToLine]);

  useEffect(() => {
    if (scrollTarget) scrollToLine(scrollTarget.line);
  }, [scrollTarget, scrollToLine]);

  // A line number counts the filtered lines, so `#L{n}` only holds for the
  // filter and run it was written in: drop it when either changes.
  const linkedFilterRef = useRef(filter);
  useEffect(() => {
    if (linkedFilterRef.current === filter) return;
    linkedFilterRef.current = filter;
    clearLineHash();
    setLinkedLine(null);
  }, [filter]);
  // Leaving the view (another tab or run) drops the hash too. Deferred, so a
  // development StrictMode remount doesn't strip a hash it is about to use.
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      queueMicrotask(() => {
        if (!mountedRef.current) clearLineHash();
      });
    };
  }, []);

  const linkLine = useCallback(
    (lineNumber: number) => {
      writeHash(`#${logLineId(lineNumber)}`);
      setLinkedLine(lineNumber);
      scrollToLine(lineNumber);
    },
    [scrollToLine],
  );

  const showJumpToLatest = active && !complete && unseen > 0;

  return (
    <Box>
      {error && visibleLines.length > 0 ? (
        <Typography variant="body2" color="error.main" sx={{ px: 2, py: 1 }}>
          {error}
        </Typography>
      ) : null}

      <Box
        sx={{
          py: 1,
          fontFamily: "var(--font-mono)",
          fontSize: 12.5,
          lineHeight: 1.6,
        }}
      >
        {visibleLines.length === 0 ? (
          <Typography
            variant="body2"
            color={error ? "error.main" : "text.secondary"}
            sx={{ px: 2, py: 1 }}
          >
            {error
              ? error
              : loading
                ? "Loading logs…"
                : complete
                  ? "No logs for this stream."
                  : "No logs yet."}
          </Typography>
        ) : (
          visibleLines.map((line, index) => (
            <LogRow
              key={`${line.stream}-${String(line.seq)}`}
              line={line}
              lineNumber={index + 1}
              showTimestamp={showTimestamps}
              needle={
                needle && line.content.toLowerCase().includes(needle)
                  ? needle
                  : ""
              }
              current={activeLine === index + 1}
              linked={linkedLine === index + 1}
              onLink={linkLine}
            />
          ))
        )}
      </Box>

      {showJumpToLatest ? (
        <Box
          sx={{
            position: "sticky",
            bottom: 16,
            display: "flex",
            justifyContent: "center",
            pointerEvents: "none",
          }}
        >
          <Chip
            icon={<KeyboardArrowDownIcon />}
            color="primary"
            clickable
            onClick={jumpToLatest}
            aria-label="Jump to latest logs"
            label={unseen === 1 ? "1 new line" : `${String(unseen)} new lines`}
            sx={{ pointerEvents: "auto", boxShadow: 3, fontWeight: 600 }}
          />
        </Box>
      ) : null}
    </Box>
  );
}
