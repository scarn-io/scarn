"use client";

import { Box, MenuItem, Select } from "@mui/material";
import { formatClockTime } from "./format-datetime";
import { runStatusWord, type StepThreadRun } from "./step-thread-model";

/**
 * Picks one of a step's runs (`?run=`), newest first, each with its start
 * time or status. The closed picker reads `label(run)`.
 */
export function StepRunPicker({
  runs,
  run,
  onChange,
  ariaLabel,
  label = (shown) => `Run ${String(shown.runNumber)}`,
}: {
  runs: readonly StepThreadRun[];
  run: StepThreadRun;
  onChange: (runNumber: number) => void;
  ariaLabel: string;
  label?: (run: StepThreadRun) => string;
}) {
  const latestRunNumber = runs.at(-1)?.runNumber;
  return (
    <Select
      size="small"
      value={run.runNumber}
      onChange={(event) => {
        onChange(event.target.value);
      }}
      renderValue={() => label(run)}
      inputProps={{ "aria-label": ariaLabel }}
      sx={{
        fontSize: 13,
        minWidth: 120,
        "& .MuiSelect-select": { py: 0.5 },
      }}
    >
      {[...runs].reverse().map((candidate) => {
        const startedAt = formatClockTime(candidate.startedAt);
        return (
          <MenuItem
            key={candidate.taskRunId}
            value={candidate.runNumber}
            sx={{ fontSize: 13 }}
          >
            Run {candidate.runNumber}
            <Box component="span" sx={{ color: "text.secondary" }}>
              &nbsp;· {startedAt ?? runStatusWord(candidate.status)}
              {candidate.runNumber === latestRunNumber ? " · latest" : ""}
            </Box>
          </MenuItem>
        );
      })}
    </Select>
  );
}
