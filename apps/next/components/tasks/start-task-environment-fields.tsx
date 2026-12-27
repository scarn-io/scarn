"use client";

/**
 * The start dialog's Environment select: the step's or repo's default first,
 * then the project's named environments.
 */
import { MenuItem, TextField } from "@mui/material";
import type { ProjectEnvironment } from "./use-project-environments";

const DEFAULT_VALUE = "";

export function StartTaskEnvironmentField({
  defaultLabel,
  environments,
  value,
  error,
  onChange,
}: {
  defaultLabel: string;
  environments: readonly ProjectEnvironment[];
  value: string;
  error: string | undefined;
  onChange: (name: string) => void;
}) {
  const helperText = error ?? "Runs this Task in a named environment instead.";
  return (
    <TextField
      select
      label="Environment"
      value={value}
      error={error !== undefined}
      helperText={helperText}
      onChange={(event) => {
        onChange(event.target.value);
      }}
      slotProps={{
        select: { displayEmpty: true },
        inputLabel: { shrink: true },
      }}
    >
      <MenuItem value={DEFAULT_VALUE}>{defaultLabel}</MenuItem>
      {environments.map((environment) => (
        <MenuItem key={environment.name} value={environment.name}>
          {environment.name}
        </MenuItem>
      ))}
    </TextField>
  );
}
