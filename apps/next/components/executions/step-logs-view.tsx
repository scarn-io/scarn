"use client";

/**
 * The step page's Logs view (decision 5): one run's raw log lines. A toolbar
 * (stream filter, search with "3 of 12" and up/down, Enter/Shift+Enter and
 * ⌘F/Ctrl+F, "Jump to error", Live chip, line and warning counts,
 * timestamps, "Download logs") sits over `LogViewer`. Moving to a match or an
 * error stops follow. On the run page the lines flow in the page's scroller
 * (`scrollRef`) and the toolbar sticks under the tab bar (`stickyTop`); the
 * run picker lives in the step's status line. Without a `scrollRef` (the Task
 * page) the view scrolls in its own container and the toolbar carries the
 * run picker (`onRunChange`).
 */

import ErrorOutlineIcon from "@mui/icons-material/ErrorOutline";
import FileDownloadOutlinedIcon from "@mui/icons-material/FileDownloadOutlined";
import {
  Box,
  Button,
  Chip,
  CircularProgress,
  IconButton,
  Stack,
  Tooltip,
  Typography,
} from "@mui/material";
import {
  useDeferredValue,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { downloadRunLogs } from "./log-download";
import {
  findErrorLines,
  findLogMatches,
  logSearchNeedle,
  type LogScrollTarget,
} from "./log-lines";
import { LogSearchField, useFindShortcut } from "./log-search-field";
import { LogViewer, filterLogLines, type LogStreamFilter } from "./log-viewer";
import { StepRunPicker } from "./step-run-picker";
import { isRunLive, type StepThreadRun } from "./step-thread-model";
import { useTaskRunLogs } from "./use-task-run-logs";

const FILTERS: { value: LogStreamFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "worker", label: "Worker" },
  { value: "ai-server", label: "AI server" },
];

/** The run `?run=` names, or the latest run when it names none. */
export function selectLogsRun(
  runs: readonly StepThreadRun[],
  runNumber: number | null,
): StepThreadRun | null {
  return runs.find((run) => run.runNumber === runNumber) ?? runs.at(-1) ?? null;
}

type LogsScroll = {
  /** The page's scroller the lines flow in; absent, the view scrolls itself. */
  scrollRef?: RefObject<HTMLDivElement | null>;
  /** With `scrollRef`: where the toolbar sticks (px from the top). */
  stickyTop?: number;
};

export function StepLogsView({
  stepName,
  runs,
  loading,
  runNumber,
  onRunChange,
  filter,
  onFilterChange,
  scrollRef,
  stickyTop = 0,
}: {
  /** Names the downloaded file (`<step>-run<N>.log`). */
  stepName: string;
  /** The step's runs, oldest first. */
  runs: readonly StepThreadRun[];
  /** The runs are still loading. */
  loading: boolean;
  /** `?run=`; `null` shows the latest run. */
  runNumber: number | null;
  /** Shows the run picker in the toolbar; absent when the page has its own. */
  onRunChange?: (runNumber: number) => void;
  filter: LogStreamFilter;
  onFilterChange: (filter: LogStreamFilter) => void;
} & LogsScroll) {
  const run = selectLogsRun(runs, runNumber);

  if (!run) {
    return (
      <Box sx={{ px: { xs: 1.5, md: 3 }, py: 3 }}>
        {loading ? (
          <Stack direction="row" spacing={1} alignItems="center">
            <CircularProgress size={14} />
            <Typography variant="body2" color="text.secondary">
              Loading runs…
            </Typography>
          </Stack>
        ) : (
          <Typography variant="body2" color="text.secondary">
            This visit has no logs: it hasn&apos;t run a task.
          </Typography>
        )}
      </Box>
    );
  }

  return (
    <RunLogs
      key={run.taskRunId}
      stepName={stepName}
      runs={runs}
      run={run}
      onRunChange={onRunChange}
      filter={filter}
      onFilterChange={onFilterChange}
      scrollRef={scrollRef}
      stickyTop={stickyTop}
    />
  );
}

function RunLogs({
  stepName,
  runs,
  run,
  onRunChange,
  filter,
  onFilterChange,
  scrollRef: pageScrollRef,
  stickyTop = 0,
}: {
  stepName: string;
  runs: readonly StepThreadRun[];
  run: StepThreadRun;
  onRunChange?: (runNumber: number) => void;
  filter: LogStreamFilter;
  onFilterChange: (filter: LogStreamFilter) => void;
} & LogsScroll) {
  const ownScrollRef = useRef<HTMLDivElement>(null);
  const scrollRef = pageScrollRef ?? ownScrollRef;
  const pageScroll = pageScrollRef !== undefined;
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [showTimestamps, setShowTimestamps] = useState(false);
  const [query, setQuery] = useState("");
  const [matchIndex, setMatchIndex] = useState(0);
  const [errorIndex, setErrorIndex] = useState(-1);
  const [activeLine, setActiveLine] = useState<number | null>(null);
  const [scrollTarget, setScrollTarget] = useState<LogScrollTarget | null>(
    null,
  );
  const live = isRunLive(run.status);
  const logs = useTaskRunLogs(run.taskRunId, live);
  const visibleLines = useMemo(
    () => filterLogLines(logs.lines, filter),
    [logs.lines, filter],
  );
  const lineCount = visibleLines.length;
  const warnings = useMemo(
    () => logs.lines.filter((line) => line.level === "warn").length,
    [logs.lines],
  );
  const deferredQuery = useDeferredValue(query);
  const needle = logSearchNeedle(query);
  const matches = useMemo(
    () => findLogMatches(visibleLines, needle),
    [visibleLines, needle],
  );
  const errorLines = useMemo(() => findErrorLines(visibleLines), [visibleLines]);

  const goToLine = (line: number) => {
    setActiveLine(line);
    setScrollTarget((previous) => ({
      line,
      nonce: (previous?.nonce ?? 0) + 1,
    }));
  };

  const stepMatch = (delta: 1 | -1) => {
    if (matches.length === 0) return;
    const next =
      activeLine !== null && matches[matchIndex] === activeLine
        ? (matchIndex + delta + matches.length) % matches.length
        : delta > 0
          ? 0
          : matches.length - 1;
    const line = matches[next];
    if (line === undefined) return;
    setMatchIndex(next);
    goToLine(line);
  };

  const changeQuery = (value: string) => {
    setQuery(value);
    setMatchIndex(0);
    const first = findLogMatches(visibleLines, logSearchNeedle(value))[0];
    if (first === undefined) {
      setActiveLine(null);
      return;
    }
    goToLine(first);
  };

  const jumpToError = () => {
    if (errorLines.length === 0) return;
    const next = (errorIndex + 1) % errorLines.length;
    const line = errorLines[next];
    if (line === undefined) return;
    setErrorIndex(next);
    goToLine(line);
  };

  const download = () => {
    downloadRunLogs({
      stepName,
      runNumber: run.runNumber,
      lines: logs.lines,
      complete: logs.complete,
    });
  };

  useFindShortcut(searchRef, rootRef, scrollRef);

  const viewer = (
    <LogViewer
      logs={logs}
      active={live}
      filter={filter}
      showTimestamps={showTimestamps}
      scrollRef={scrollRef}
      query={deferredQuery}
      activeLine={activeLine}
      scrollTarget={scrollTarget}
    />
  );

  const shownMatch =
    activeLine !== null && matches[matchIndex] === activeLine
      ? matchIndex + 1
      : 0;

  return (
    <Box
      ref={rootRef}
      sx={
        pageScroll
          ? { flex: "1 0 auto" }
          : { flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }
      }
    >
      <Stack
        direction="row"
        alignItems="center"
        spacing={1}
        useFlexGap
        flexWrap="wrap"
        sx={{
          px: { xs: 1.5, md: 2 },
          py: 1,
          flexShrink: 0,
          borderBottom: 1,
          borderColor: "divider",
          ...(pageScroll
            ? {
                position: "sticky",
                top: stickyTop,
                zIndex: 2,
                backgroundColor: "background.default",
              }
            : {}),
        }}
      >
        {onRunChange ? (
          <StepRunPicker
            runs={runs}
            run={run}
            onChange={onRunChange}
            ariaLabel="Logs run"
          />
        ) : null}
        <Stack direction="row" spacing={0.5} role="group" aria-label="Streams">
          {FILTERS.map((option) => {
            const selected = filter === option.value;
            return (
              <Chip
                key={option.value}
                size="small"
                label={option.label}
                clickable
                aria-pressed={selected}
                variant={selected ? "filled" : "outlined"}
                onClick={() => {
                  onFilterChange(option.value);
                }}
              />
            );
          })}
        </Stack>
        <LogSearchField
          inputRef={searchRef}
          query={query}
          onQueryChange={changeQuery}
          onStep={stepMatch}
          matchCount={matches.length}
          currentMatch={shownMatch}
        />
        <Box sx={{ flex: 1 }} />
        {errorLines.length > 0 ? (
          <Button
            size="small"
            color="error"
            variant="outlined"
            startIcon={<ErrorOutlineIcon fontSize="small" />}
            onClick={jumpToError}
            sx={{ textTransform: "none", py: 0.125 }}
          >
            {errorLines.length > 1 && errorIndex >= 0
              ? `Next error (${String(errorIndex + 1)} of ${String(errorLines.length)})`
              : "Jump to error"}
          </Button>
        ) : null}
        {live && !logs.complete ? (
          <Chip size="small" color="info" label="Live" />
        ) : null}
        <Typography
          variant="caption"
          sx={{ color: "text.disabled", whiteSpace: "nowrap" }}
        >
          {lineCount} {lineCount === 1 ? "line" : "lines"}
          {warnings > 0
            ? ` · ${String(warnings)} ${warnings === 1 ? "warning" : "warnings"}`
            : ""}
        </Typography>
        <Chip
          size="small"
          label="Timestamps"
          clickable
          aria-pressed={showTimestamps}
          variant={showTimestamps ? "filled" : "outlined"}
          onClick={() => {
            setShowTimestamps((shown) => !shown);
          }}
        />
        <Tooltip
          title={
            logs.complete
              ? "Download logs"
              : "Download the lines received so far"
          }
        >
          <span>
            <IconButton
              size="small"
              aria-label="Download logs"
              disabled={logs.lines.length === 0}
              onClick={download}
            >
              <FileDownloadOutlinedIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
      </Stack>

      {pageScroll ? (
        viewer
      ) : (
        <Box
          ref={ownScrollRef}
          data-testid="step-logs-scroll"
          sx={{ flex: 1, minHeight: 0, overflow: "auto" }}
        >
          {viewer}
        </Box>
      )}
    </Box>
  );
}