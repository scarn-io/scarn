"use client";

/**
 * The step's status line (decision 4), under the run header: the step's
 * status icon and name, its status, its duration and, when it ran more than
 * once, the run picker reading "run 2 of 3" (`?run=`, for every tab), then
 * the step's `⋯` menu. It scrolls away with the header.
 */

import { Box, Stack, Typography } from "@mui/material";
import type { ReactNode, Ref } from "react";
import { Elapsed } from "./elapsed";
import type { ExecutionHeaderStep } from "./execution-header-step";
import { StepRunPicker } from "./step-run-picker";
import { StepRunStatusIcon, getStepRunStatusLabel } from "./step-run-status-icon";
import { isRunLive, type StepThreadRun } from "./step-thread-model";
import { visitTiming } from "./visit-labels";

const truncateSx = {
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
} as const;

/** "run 2 of 3": a run's place among the step's runs. */
export const runOfLabel = (
  run: Pick<StepThreadRun, "runNumber">,
  runs: readonly StepThreadRun[],
): string => `run ${String(run.runNumber)} of ${String(runs.length)}`;

export function StepStatusLine({
  step,
  runs,
  run,
  onRunChange,
  menu,
  ref,
}: {
  step: ExecutionHeaderStep;
  /** The step's runs, oldest first. */
  runs: readonly StepThreadRun[];
  /** The run `?run=` shows (the latest when it names none); `null` before any. */
  run: StepThreadRun | null;
  onRunChange: (runNumber: number) => void;
  /** The step's `⋯` menu. */
  menu: ReactNode;
  ref?: Ref<HTMLDivElement>;
}) {
  const timing = run?.startedAt
    ? { startedAt: run.startedAt, completedAt: run.completedAt }
    : step.visit
      ? visitTiming(step.visit)
      : null;
  const running = run
    ? isRunLive(run.status)
    : step.visit?.status === "active" || step.visit?.status === "waiting";
  return (
    <Stack
      ref={ref}
      direction="row"
      spacing={0.75}
      alignItems="center"
      data-testid="run-step-bar"
      sx={{
        flexShrink: 0,
        minHeight: 48,
        px: { xs: 1.5, md: 3 },
        py: 0.5,
        backgroundColor: "background.paper",
      }}
    >
      <StepRunStatusIcon status={step.status} />
      <Typography
        variant="subtitle1"
        component="h2"
        sx={{ fontWeight: 600, flexShrink: 1, ...truncateSx }}
      >
        {step.name}
      </Typography>
      <Typography
        variant="body2"
        color="text.secondary"
        sx={{
          whiteSpace: "nowrap",
          flexShrink: 0,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        <Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}>
          · {getStepRunStatusLabel(step.status)}
        </Box>
        {timing ? (
          <>
            {" · "}
            <Elapsed
              startedAt={timing.startedAt}
              completedAt={timing.completedAt}
              isRunning={running && timing.completedAt === null}
            />
          </>
        ) : null}
      </Typography>
      {run && runs.length > 1 ? (
        <Box sx={{ flexShrink: 0, pl: 0.5 }}>
          <StepRunPicker
            runs={runs}
            run={run}
            onChange={onRunChange}
            ariaLabel="Step run"
            label={(shown) => runOfLabel(shown, runs)}
          />
        </Box>
      ) : null}
      <Box sx={{ flex: 1 }} />
      {menu}
    </Stack>
  );
}
