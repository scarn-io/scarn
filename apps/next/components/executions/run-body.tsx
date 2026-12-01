"use client";

/**
 * One run's work, read from its `conversation` log stream: what the agent
 * said and did, live while the run runs. Mounting it reads the run's logs, so
 * hosts mount it only for runs the person has open. `chrome="thread"` is the
 * run section's body, with the steering messages, the start line and the
 * Output/Logs footer; `chrome="timeline"` leaves those to the step timeline.
 */

import { Box, Button, Stack, Typography } from "@mui/material";
import { Fragment, useEffect, useMemo, useState, type RefObject } from "react";
import { ThinkingIndicator } from "./conversation-parts";
import { formatElapsedMs } from "./elapsed";
import { formatClockTime } from "./format-datetime";
import { Prose } from "./prose";
import { RunArtifactsCard } from "./run-artifacts-card";
import {
  runCause,
  runDurationMs,
  runTailIndicator,
  type StepThreadRun,
} from "./step-thread-model";
import {
  buildThreadItems,
  foldItems,
  runFinalText,
  startPrompt,
} from "./thread-items";
import {
  ActivityRow,
  SectionHeader,
  StartLine,
  TextLink,
} from "./thread-parts";
import { RunMessages, SessionNoteLine } from "./thread-question-parts";
import { useFollowScroll } from "./use-follow-scroll";
import { useTaskRunLogs } from "./use-task-run-logs";

export const NO_FOLLOW: RefObject<HTMLElement | null> = { current: null };

/** Re-renders every second while `ticking`, for live durations. */
export function useNowMs(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(id);
    };
  }, [ticking]);
  return now;
}

export type RunBodyChrome = "thread" | "timeline";

export function RunBody({
  run,
  live,
  nowMs,
  followRef,
  onOpenOutput,
  onOpenLogs,
  chrome = "thread",
  onFinalText,
}: {
  run: StepThreadRun;
  live: boolean;
  nowMs: number;
  followRef: RefObject<HTMLElement | null>;
  onOpenOutput: () => void;
  onOpenLogs: () => void;
  chrome?: RunBodyChrome;
  /**
   * Told the final text the shown work ends with (`runFinalText`), or `null`
   * once it's clear the work shows nothing: no conversation captured, or the
   * logs failed to load.
   */
  onFinalText?: (taskRunId: string, finalText: string | null) => void;
}) {
  const logs = useTaskRunLogs(run.taskRunId, live);
  const events = logs.conversationEvents;
  const items = useMemo(
    () => buildThreadItems(events, { running: live }),
    [events, live],
  );
  const prompt = useMemo(() => startPrompt(events), [events]);
  const finalText = useMemo(() => runFinalText(events), [events]);
  const [unfolded, setUnfolded] = useState(false);
  const foldable = foldItems(items);
  const fold = unfolded ? null : foldable;
  const { unseen, jumpToLatest } = useFollowScroll(followRef, events.length);

  // `useTaskRunLogs` reports `loading: false` before its first fetch starts, so
  // "nothing captured" waits until a load has actually been seen.
  const [sawLoading, setSawLoading] = useState(false);
  if (logs.loading && !sawLoading) setSawLoading(true);
  const settled = logs.complete || (sawLoading && !logs.loading);
  const showLoading = !live && !settled && !logs.error && events.length === 0;
  const showEmpty = !live && settled && !logs.error && events.length === 0;
  const shownFinalText =
    events.length > 0 ? finalText : showEmpty || logs.error ? null : undefined;
  useEffect(() => {
    if (shownFinalText !== undefined) {
      onFinalText?.(run.taskRunId, shownFinalText);
    }
  }, [onFinalText, run.taskRunId, shownFinalText]);
  const trailingEndMs = run.completedAt ? Date.parse(run.completedAt) : nowMs;
  const lastItem = items.at(-1);
  const duration = runDurationMs(run, nowMs);
  const startedAt = formatClockTime(run.startedAt);
  const tail = runTailIndicator({
    status: run.status,
    hasConversation: events.length > 0,
    activityActive: lastItem?.type === "activity" && lastItem.active,
  });

  const inThread = chrome === "thread";

  return (
    <Stack spacing={2.5} sx={{ pt: inThread ? 1.5 : 0 }}>
      {inThread ? (
        <>
          <RunMessages run={run} />
          <StartLine prompt={prompt}>
            {runCause(run)}
            {startedAt ? ` · ${startedAt}` : ""}
          </StartLine>
        </>
      ) : prompt ? (
        <StartLine prompt={prompt}>Agent prompt</StartLine>
      ) : null}
      <SessionNoteLine run={run} />
      {items.map((item, index) => {
        if (fold && index < fold.visibleFrom) return null;
        return (
          <Fragment key={item.id}>
            {foldable && index === (fold ? fold.visibleFrom : 0) ? (
              <SectionHeader open={unfolded} onToggle={setUnfolded}>
                {unfolded
                  ? "Hide earlier updates"
                  : `${String(foldable.hidden)} earlier updates${
                      foldable.durationMs !== null &&
                      foldable.durationMs >= 1000
                        ? ` · ${formatElapsedMs(foldable.durationMs)}`
                        : ""
                    }`}
              </SectionHeader>
            ) : null}
            {item.type === "narration" ? (
              <Box data-quotable>
                <Prose text={item.text} />
              </Box>
            ) : null}
            {item.type === "activity" ? (
              <ActivityRow item={item} endMs={trailingEndMs} />
            ) : null}
            {item.type === "session-error" ? (
              <Typography
                variant="body2"
                color="error.main"
                sx={{ whiteSpace: "pre-wrap" }}
              >
                {item.message}
              </Typography>
            ) : null}
          </Fragment>
        );
      })}
      {logs.error ? (
        <Typography variant="body2" color="error.main">
          {logs.error}
        </Typography>
      ) : null}
      {showLoading ? (
        <Typography variant="body2" color="text.secondary">
          Loading conversation…
        </Typography>
      ) : null}
      {showEmpty ? (
        <Typography variant="body2" color="text.secondary">
          No conversation captured ·{" "}
          <TextLink onClick={onOpenLogs}>Open logs</TextLink>
        </Typography>
      ) : null}
      {tail === "thinking" ? (
        <Box sx={{ ml: -1.5 }}>
          <ThinkingIndicator />
        </Box>
      ) : null}
      {tail === "spinning-up" ? (
        <Stack direction="row" alignItems="baseline" sx={{ ml: -1.5 }}>
          <ThinkingIndicator label="Spinning up agent…" />
          <TextLink onClick={onOpenLogs}>See logs</TextLink>
        </Stack>
      ) : null}
      {!live ? <RunArtifactsCard taskRunId={run.taskRunId} /> : null}
      {run.status === "cancelled" ? (
        <Typography variant="body2" color="text.secondary">
          Stopped: a newer run was started ·{" "}
          <TextLink onClick={onOpenLogs}>View logs</TextLink>
        </Typography>
      ) : null}
      {inThread && !live && run.status !== "cancelled" ? (
        <Typography variant="body2" sx={{ color: "text.disabled" }}>
          {duration === null ? "" : `${formatElapsedMs(duration)} · `}
          <TextLink onClick={onOpenOutput}>Output</TextLink>
          {" · "}
          <TextLink onClick={onOpenLogs}>Logs</TextLink>
        </Typography>
      ) : null}
      {unseen > 0 ? (
        <Box
          sx={{
            position: "sticky",
            bottom: 8,
            display: "flex",
            justifyContent: "center",
            pointerEvents: "none",
          }}
        >
          <Button
            size="small"
            variant="contained"
            color="inherit"
            onClick={jumpToLatest}
            sx={{ pointerEvents: "auto", borderRadius: 4 }}
          >
            New updates ↓
          </Button>
        </Box>
      ) : null}
    </Stack>
  );
}
