"use client";

/**
 * The step's status line (decision 4), under the run header: the step's
 * status icon and name, its status, its duration and, when it ran more than
 * once, the run picker reading "run 2 of 3" (`?run=`, for every tab), then
 * the attempt picker and the step's `⋯` menu. A step the attempt carried over
 * says which attempt it is from. On a phone the first row is the step and its
 * menu, and the pickers start a second one. It scrolls away with the header.
 */

import { Box, Stack, Typography } from "@mui/material";
import type { ReactNode, Ref } from "react";
import { CarriedChip } from "./carried-chip";
import { Elapsed } from "./elapsed";
import type { ExecutionHeaderStep } from "./execution-header-step";
import { StepRunPicker } from "./step-run-picker";
import {
  StepRunStatusIcon,
  getStepRunStatusLabel,
} from "./step-run-status-icon";
import { isRunLive, type StepThreadRun } from "./step-thread-model";
import { visitTiming } from "./visit-labels";

const truncateSx = {
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
} as const;

/** Room the step's `⋯` menu needs beside its name on a phone. */
const MENU_SPACE = 48;

/** On a phone the pickers come after the menu, on the second row. */
const PICKERS_ORDER = { xs: 1, sm: 0 } as const;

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
  carriedFrom,
  attemptPicker,
  menu,
  ref,
}: {
  step: ExecutionHeaderStep;
  /** The step's runs, oldest first. */
  runs: readonly StepThreadRun[];
  /** The run `?run=` shows (the latest when it names none); `null` before any. */
  run: StepThreadRun | null;
  onRunChange: (runNumber: number) => void;
  /** The earlier attempt the visit was carried from, if it was. */
  carriedFrom: number | null;
  attemptPicker: ReactNode;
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
      alignItems="center"
      flexWrap="wrap"
      useFlexGap
      columnGap={0.75}
      rowGap={0.5}
      data-testid="run-step-bar"
      sx={{
        flexShrink: 0,
        minHeight: 48,
        px: { xs: 1.5, md: 3 },
        py: { xs: 0.75, sm: 0.5 },
        backgroundColor: "background.paper",
      }}
    >
      <Stack
        direction="row"
        alignItems="center"
        spacing={0.75}
        sx={{
          minWidth: 0,
          flex: {
            xs: `1 1 calc(100% - ${String(MENU_SPACE)}px)`,
            sm: "0 1 auto",
          },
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
      </Stack>
      {run && runs.length > 1 ? (
        <Box
          sx={{ flexShrink: 0, pl: { xs: 0, sm: 0.5 }, order: PICKERS_ORDER }}
        >
          <StepRunPicker
            runs={runs}
            run={run}
            onChange={onRunChange}
            ariaLabel="Step run"
            label={(shown) => runOfLabel(shown, runs)}
          />
        </Box>
      ) : null}
      {carriedFrom !== null ? (
        <Box sx={{ display: "flex", order: PICKERS_ORDER }}>
          <CarriedChip from={carriedFrom} />
        </Box>
      ) : null}
      <Box
        sx={{
          display: { xs: "contents", sm: "flex" },
          alignItems: "center",
          gap: 0.75,
          ml: "auto",
        }}
      >
        <Box sx={{ display: "flex", order: PICKERS_ORDER }}>
          {attemptPicker}
        </Box>
        {menu}
      </Box>
    </Stack>
  );
}
