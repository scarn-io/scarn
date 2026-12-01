"use client";

/**
 * A step's conversation across every run of it (decision 1): one section per
 * task that ran the step, oldest first. Only expanded sections read their
 * task's `conversation` log stream (decision 2); collapsed sections show only
 * what the thread endpoint returns.
 */

import { Box, CircularProgress, Stack, Typography } from "@mui/material";
import type { MouseEvent, RefObject } from "react";
import { formatElapsedMs } from "./elapsed";
import { formatClockTime } from "./format-datetime";
import { QuoteButton } from "./quote-button";
import { NO_FOLLOW, RunBody, useNowMs } from "./run-body";
import {
  isRunLive,
  runCause,
  runDurationMs,
  runStatusWord,
  type StepThreadRun,
} from "./step-thread-model";
import { SECTION_INDENT, SectionHeader } from "./thread-parts";

/**
 * Explicit toggles win; otherwise only the latest run is open, unless
 * `latestOpen` is false (a conversation visit, whose chat comes first).
 */
export const isRunOpen = (
  expanded: Record<string, boolean>,
  taskId: string,
  latest: boolean,
  latestOpen = true,
): boolean => expanded[taskId] ?? (latest && latestOpen);

export function StepThread({
  runs,
  expanded,
  onToggleRun,
  scrollRef,
  onQuote,
  onOpenOutput,
  onOpenLogs,
  latestOpen = true,
}: {
  runs: StepThreadRun[];
  /** Explicit expand/collapse choices keyed by task id. */
  expanded: Record<string, boolean>;
  onToggleRun: (taskId: string, open: boolean) => void;
  /** The thread's scroll container; the latest run follows it while live. */
  scrollRef: RefObject<HTMLElement | null>;
  /** Absent when there's no message box to quote into. */
  onQuote?: (text: string) => void;
  onOpenOutput: (run: StepThreadRun) => void;
  onOpenLogs: (run: StepThreadRun) => void;
  /** Whether the latest run starts open; see `isRunOpen`. */
  latestOpen?: boolean;
}) {
  const nowMs = useNowMs(runs.some((run) => isRunLive(run.status)));
  return (
    <Box sx={{ position: "relative" }}>
      <Stack spacing={3}>
        {runs.map((run, index) => {
          const latest = index === runs.length - 1;
          return (
            <RunSection
              key={run.taskRunId}
              run={run}
              nowMs={nowMs}
              open={isRunOpen(expanded, run.taskRunId, latest, latestOpen)}
              onToggle={(open) => {
                onToggleRun(run.taskRunId, open);
              }}
              followRef={latest ? scrollRef : NO_FOLLOW}
              onOpenOutput={() => {
                onOpenOutput(run);
              }}
              onOpenLogs={() => {
                onOpenLogs(run);
              }}
            />
          );
        })}
      </Stack>
      {onQuote ? <QuoteButton onQuote={onQuote} /> : null}
    </Box>
  );
}

/** "Run N · cause · duration · status", the run section's header line. */
export function runHeaderParts(run: StepThreadRun, nowMs: number): string[] {
  const duration = runDurationMs(run, nowMs);
  return [
    runCause(run),
    duration === null ? "" : formatElapsedMs(duration),
    runStatusWord(run.status),
  ].filter(Boolean);
}

/**
 * One run of the step: the header (sticky while open) toggles between the
 * full conversation and a one-line summary.
 */
export function RunSection({
  run,
  nowMs,
  open,
  onToggle,
  followRef = NO_FOLLOW,
  onOpenOutput,
  onOpenLogs,
}: {
  run: StepThreadRun;
  nowMs: number;
  open: boolean;
  onToggle: (open: boolean) => void;
  followRef?: RefObject<HTMLElement | null>;
  onOpenOutput: () => void;
  onOpenLogs: () => void;
}) {
  const live = isRunLive(run.status);
  const startedAt = formatClockTime(run.startedAt);
  return (
    <Box data-run-section={run.runNumber} data-task-id={run.taskRunId}>
      <SectionHeader
        prominent
        sticky={open}
        open={open}
        onToggle={onToggle}
        leading={
          run.status === "running" ? (
            <CircularProgress size={12} thickness={5} sx={{ flexShrink: 0 }} />
          ) : null
        }
        meta={startedAt}
      >
        <Box component="span" sx={{ fontWeight: 600 }}>
          Run {run.runNumber}
        </Box>
        <Box component="span" sx={{ color: "text.secondary" }}>
          {" · "}
          {runHeaderParts(run, nowMs).join(" · ")}
        </Box>
      </SectionHeader>
      {open ? (
        <RunBody
          run={run}
          live={live}
          nowMs={nowMs}
          followRef={followRef}
          onOpenOutput={onOpenOutput}
          onOpenLogs={onOpenLogs}
        />
      ) : (
        <CollapsedRun
          run={run}
          onExpand={() => {
            onToggle(true);
          }}
        />
      )}
    </Box>
  );
}

/** Expand on click unless the click was a text selection or hit a control. */
const expandOnClick = (onExpand: () => void) => (event: MouseEvent) => {
  if (event.target instanceof Element && event.target.closest("button, a"))
    return;
  if (window.getSelection()?.toString()) return;
  onExpand();
};

function CollapsedRun({
  run,
  onExpand,
}: {
  run: StepThreadRun;
  onExpand: () => void;
}) {
  const message = run.messages.at(-1);
  const stopped = run.status === "cancelled";
  if (!message && !stopped) return null;
  return (
    <Stack
      spacing={0.75}
      onClick={expandOnClick(onExpand)}
      sx={{ pl: SECTION_INDENT, pt: 0.75, cursor: "pointer" }}
    >
      {message ? (
        <Typography
          variant="body2"
          sx={{
            color: "primary.light",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {`You: “${message.body}”`}
        </Typography>
      ) : null}
      {stopped ? (
        <Typography variant="body2" sx={{ color: "text.disabled" }}>
          Stopped: a newer run was started.
        </Typography>
      ) : null}
    </Stack>
  );
}
