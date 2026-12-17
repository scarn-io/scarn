"use client";

/**
 * The step timeline's own rows: the divider where a run starts (with its
 * Output and Logs links), a steering message, and an earlier run's work
 * folded to one line that mounts `RunBody`, and so reads the run's logs, only
 * once opened.
 */

import { Box, Stack, Typography } from "@mui/material";
import type { ConversationMessageContract } from "@scarn/api/frontend-contracts";
import { StatusGlyph } from "@/components/common/status-glyph";
import { formatElapsedMs } from "./elapsed";
import { formatClockTime } from "./format-datetime";
import { NO_FOLLOW, RunBody } from "./run-body";
import {
  isRunLive,
  runDurationMs,
  runStatusWord,
  type StepThreadRun,
} from "./step-thread-model";
import { SectionHeader, TextLink } from "./thread-parts";
import { UserBubble } from "./user-bubble";

/** "Retried with steering · 2:14 pm", with the run's status once it ends. */
export function runDividerLabel(
  cause: string,
  run: Pick<StepThreadRun, "startedAt" | "createdAt" | "status">,
): string {
  const time = formatClockTime(run.startedAt ?? run.createdAt);
  const status =
    run.status === "succeeded" || isRunLive(run.status)
      ? null
      : runStatusWord(run.status);
  return [cause, time, status].filter(Boolean).join(" · ");
}

export function RunDivider({
  run,
  cause,
  onOpenOutput,
  onOpenLogs,
}: {
  run: StepThreadRun;
  cause: string;
  onOpenOutput: () => void;
  onOpenLogs: () => void;
}) {
  const live = isRunLive(run.status);
  return (
    <Stack
      direction="row"
      alignItems="center"
      spacing={1.5}
      data-run-start={run.runNumber}
      data-task-id={run.taskRunId}
      sx={{ color: "text.disabled", scrollMarginTop: 16 }}
    >
      <Box sx={{ flex: 1, borderTop: 1, borderColor: "divider" }} />
      <Stack direction="row" alignItems="center" spacing={0.75}>
        {run.status === "running" ? (
          <StatusGlyph kind="inProgress" size={10} />
        ) : null}
        <Typography variant="caption" sx={{ color: "text.secondary" }}>
          {runDividerLabel(cause, run)}
        </Typography>
        <Typography variant="caption">
          {live ? null : (
            <>
              {" · "}
              <TextLink onClick={onOpenOutput}>Output</TextLink>
            </>
          )}
          {" · "}
          <TextLink onClick={onOpenLogs}>Logs</TextLink>
        </Typography>
      </Stack>
      <Box sx={{ flex: 1, borderTop: 1, borderColor: "divider" }} />
    </Stack>
  );
}

/** A message that steered the run, as your bubble marked "Steering". */
export function SteerMessage({
  message,
}: {
  message: ConversationMessageContract;
}) {
  return (
    <Stack spacing={0.5} alignItems="flex-end" data-testid="steer-message">
      <Typography variant="caption" sx={{ color: "warning.main", px: 0.5 }}>
        Steering
      </Typography>
      <Box sx={{ width: "100%" }}>
        <UserBubble body={message.body} quote={message.quoteText} />
      </Box>
    </Stack>
  );
}

/** "Worked for 4m · stopped", the folded line's label. */
export function foldedWorkLabel(
  run: Pick<StepThreadRun, "startedAt" | "completedAt" | "status">,
  nowMs: number,
): string {
  const duration = runDurationMs(run, nowMs);
  const worked =
    duration === null || duration < 1000
      ? "Worked"
      : `Worked for ${formatElapsedMs(duration)}`;
  return run.status === "cancelled" ? `${worked} · stopped` : worked;
}

/**
 * An earlier run's work as one line. `RunBody` (and its log read) mounts only
 * while open.
 */
export function FoldedWork({
  run,
  nowMs,
  open,
  onToggle,
  onOpenLogs,
  onFinalText,
}: {
  run: StepThreadRun;
  nowMs: number;
  open: boolean;
  onToggle: (open: boolean) => void;
  onOpenLogs: () => void;
  onFinalText?: (taskRunId: string, finalText: string | null) => void;
}) {
  return (
    <Box data-testid="folded-work" data-open={open}>
      <SectionHeader open={open} onToggle={onToggle}>
        {foldedWorkLabel(run, nowMs)}
        {" · "}
        {open ? "Hide" : "Show"}
      </SectionHeader>
      {open ? (
        <Box sx={{ pt: 1.5 }}>
          <RunBody
            run={run}
            live={isRunLive(run.status)}
            nowMs={nowMs}
            followRef={NO_FOLLOW}
            onOpenOutput={() => {}}
            onOpenLogs={onOpenLogs}
            chrome="timeline"
            onFinalText={onFinalText}
          />
        </Box>
      ) : null}
    </Box>
  );
}
