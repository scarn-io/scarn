"use client";

import { memo, type MouseEvent, type ReactNode } from "react";
import { alpha, Box } from "@mui/material";
import type {
  LogLineContract,
  TaskLogStream,
} from "@scarn/api/frontend-contracts";
import { formatDateTime } from "./format-datetime";
import { logLineId } from "./log-lines";

/** Human-readable label for each persisted stream. */
const STREAM_LABELS: Record<TaskLogStream, string> = {
  worker: "worker",
  "ai-server": "ai server",
  conversation: "agent",
};

const STREAM_COLORS: Record<TaskLogStream, string> = {
  worker: "info.main",
  "ai-server": "success.main",
  conversation: "secondary.main",
};

/**
 * Severity is derived from the structured `level` the worker assigns at the
 * source and which is persisted through the feed and archive — not from the
 * message text. `error` and `warn` are surfaced; `debug`/`info` render normally.
 * (Archives predating persisted levels default to `info` on read.)
 */
type LogSeverity = "error" | "warning" | "normal";

function classifySeverity(line: LogLineContract): LogSeverity {
  if (line.level === "error") return "error";
  if (line.level === "warn") return "warning";
  return "normal";
}

/** `content` with every case-insensitive occurrence of `needle` in a `<mark>`. */
function Highlighted({
  content,
  needle,
  current,
}: {
  content: string;
  needle: string;
  current: boolean;
}) {
  if (!needle) return <>{content}</>;
  const folded = content.toLowerCase();
  const parts: ReactNode[] = [];
  let from = 0;
  let at = folded.indexOf(needle);
  while (at !== -1) {
    if (at > from) parts.push(content.slice(from, at));
    parts.push(
      <Box
        component="mark"
        key={at}
        sx={{
          color: "inherit",
          borderRadius: 0.5,
          backgroundColor: (theme) =>
            alpha(theme.palette.warning.main, current ? 0.6 : 0.3),
        }}
      >
        {content.slice(at, at + needle.length)}
      </Box>,
    );
    from = at + needle.length;
    at = folded.indexOf(needle, from);
  }
  if (from < content.length) parts.push(content.slice(from));
  return <>{parts}</>;
}

/** One log line: its `#L{n}` number link, timestamp, stream and text. */
export const LogRow = memo(function LogRow({
  line,
  lineNumber,
  showTimestamp,
  needle,
  current,
  linked,
  onLink,
}: {
  line: LogLineContract;
  lineNumber: number;
  showTimestamp: boolean;
  /** The search text, case-folded; `""` highlights nothing. */
  needle: string;
  /** The current search match or error. */
  current: boolean;
  /** The line the URL's `#L{n}` names. */
  linked: boolean;
  onLink: (lineNumber: number) => void;
}) {
  const streamColor = STREAM_COLORS[line.stream];
  const severity = classifySeverity(line);
  const isFlagged = severity !== "normal";
  const marked = current || linked;
  // Match GitHub Actions: instead of coloring the whole message red (which is
  // hard to read against a dark terminal), flagged rows get a subtle tinted
  // background, a colored left-border accent, and a bold "Error:"/"Warning:"
  // prefix — while the message text itself stays at normal readability.
  const accentColor = severity === "warning" ? "warning.main" : "error.main";
  const severityLabel = severity === "warning" ? "Warning:" : "Error:";
  return (
    <Box
      component="div"
      id={logLineId(lineNumber)}
      data-current={current ? "true" : undefined}
      sx={{
        display: "grid",
        // A fixed line-number gutter, an optional timestamp column (toggled by
        // the "Show timestamps" control and hidden on mobile), and the message
        // column. The stream label lives inline at the start of the message
        // (rendered once), so it stays visible at every breakpoint without a
        // duplicate fixed column.
        gridTemplateColumns: showTimestamp
          ? { xs: "32px 1fr", sm: "36px auto 1fr" }
          : "32px 1fr",
        columnGap: 1.5,
        px: { xs: 1.5, sm: 2 },
        whiteSpace: "pre-wrap",
        overflowWrap: "anywhere",
        ...(isFlagged
          ? {
              // A very subtle tinted band plus a left accent bar; the 3px inset
              // accent is drawn via box-shadow so it doesn't shift the grid
              // columns. Kept low-alpha to match GitHub's understated look.
              backgroundColor: (theme) =>
                alpha(
                  theme.palette[severity === "warning" ? "warning" : "error"]
                    .main,
                  0.06,
                ),
              boxShadow: (theme) =>
                `inset 3px 0 0 0 ${theme.palette[severity === "warning" ? "warning" : "error"].main}`,
            }
          : {}),
        ...(marked
          ? {
              backgroundColor: (theme) =>
                alpha(theme.palette.primary.main, 0.14),
            }
          : {}),
        "&:hover": {
          backgroundColor: isFlagged
            ? (theme) =>
                alpha(
                  theme.palette[severity === "warning" ? "warning" : "error"]
                    .main,
                  0.1,
                )
            : "action.hover",
        },
      }}
    >
      <Box
        component="a"
        href={`#${logLineId(lineNumber)}`}
        aria-label={`Link to line ${String(lineNumber)}`}
        onClick={(event: MouseEvent<HTMLAnchorElement>) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey) return;
          event.preventDefault();
          onLink(lineNumber);
        }}
        sx={{
          color: isFlagged ? accentColor : "text.disabled",
          textAlign: "right",
          userSelect: "none",
          textDecoration: "none",
          "&:hover": { color: "text.primary", textDecoration: "underline" },
        }}
      >
        {lineNumber}
      </Box>
      {showTimestamp ? (
        <Box
          component="span"
          sx={{
            color: "text.disabled",
            display: { xs: "none", sm: "block" },
            whiteSpace: "nowrap",
          }}
        >
          {formatDateTime(line.ts)}
        </Box>
      ) : null}
      <Box
        component="span"
        // On flagged rows the message text is muted to a gray so it reads as
        // secondary to the bold red severity prefix (mirroring GitHub Actions),
        // while normal rows keep the default terminal foreground.
        sx={{ minWidth: 0, color: isFlagged ? "text.secondary" : undefined }}
      >
        <Box
          component="span"
          sx={{ color: streamColor, fontWeight: 600, mr: 1 }}
        >
          {STREAM_LABELS[line.stream]}
        </Box>
        {isFlagged ? (
          <Box
            component="span"
            sx={{ color: accentColor, fontWeight: 700, mr: 0.75 }}
          >
            {severityLabel}
          </Box>
        ) : null}
        <Highlighted content={line.content} needle={needle} current={current} />
      </Box>
    </Box>
  );
});
