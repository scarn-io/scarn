"use client";

/**
 * Chat config fields shared by project "Chat defaults" and the new-chat
 * composer: the environment select and the "Agent can push" switch with its
 * warning.
 */
import {
  Alert,
  FormControlLabel,
  MenuItem,
  Stack,
  Switch,
  TextField,
} from "@mui/material";
import type { ProjectEnvironment } from "@/components/tasks/use-project-environments";
import { AGENT_CAN_PUSH_WARNING } from "./project-chat-defaults-form";

export function ChatEnvironmentField({
  environments,
  value,
  defaultLabel,
  disabled,
  helperText,
  size,
  renderName = (name) => name,
  onChange,
}: {
  environments: readonly ProjectEnvironment[];
  renderName?: (name: string) => string;
  /** `""` is `defaultLabel`. */
  value: string;
  defaultLabel: string;
  disabled: boolean;
  helperText?: string;
  size?: "small" | "medium";
  onChange: (name: string) => void;
}) {
  const names = environments.map((environment) => environment.name);
  const options =
    value !== "" && !names.includes(value) ? [value, ...names] : names;
  return (
    <TextField
      select
      label="Environment"
      value={value}
      disabled={disabled}
      helperText={helperText}
      size={size}
      onChange={(event) => {
        onChange(event.target.value);
      }}
      slotProps={{
        select: { displayEmpty: true },
        inputLabel: { shrink: true },
      }}
    >
      <MenuItem value="">{defaultLabel}</MenuItem>
      {options.map((name) => (
        <MenuItem key={name} value={name}>
          {renderName(name)}
        </MenuItem>
      ))}
    </TextField>
  );
}

export function AgentCanPushField({
  checked,
  disabled,
  warning = AGENT_CAN_PUSH_WARNING,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  /** Shown while the switch is on. */
  warning?: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <Stack spacing={1}>
      <FormControlLabel
        control={
          <Switch
            size="small"
            checked={checked}
            disabled={disabled}
            onChange={(event) => {
              onChange(event.target.checked);
            }}
          />
        }
        label="Agent can push"
      />
      {checked ? <Alert severity="warning">{warning}</Alert> : null}
    </Stack>
  );
}
