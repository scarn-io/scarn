"use client";

import {
  FormControl,
  FormControlLabel,
  FormLabel,
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type {
  ProjectConnectorContract,
  ProjectConnectorMethodContract,
  ProjectConnectorOptionContract,
} from "@scarn/api/frontend-contracts";

/** What a method is called in the connect dialog and on a connector's row. */
export const connectorMethodLabel = (
  method: ProjectConnectorMethodContract,
  connectorLabel: string,
): string => {
  if (method.label) return method.label;
  switch (method.type) {
    case "oauth":
      return `Sign in with ${connectorLabel}`;
    case "apiKey":
      return "API key";
    case "none":
      return "No sign-in needed";
  }
};

/** Why a method can't be used yet, or null when it can. */
export const connectorMethodUnavailableText = (
  method: ProjectConnectorMethodContract,
): string | null => {
  if (method.available) return null;
  return method.unavailableMessage ?? "Not available";
};

export const defaultChoices = (
  options: ProjectConnectorOptionContract[],
): Record<string, string> =>
  Object.fromEntries(options.map((option) => [option.name, option.default]));

/** The connector's options (e.g. Datadog's site), then its sign-in methods. */
export function ConnectorChoiceFields({
  connector,
  choices,
  onChoicesChange,
  methodId,
  onMethodChange,
  disabled,
}: {
  connector: ProjectConnectorContract;
  choices: Record<string, string>;
  onChoicesChange: (choices: Record<string, string>) => void;
  methodId: string;
  onMethodChange: (methodId: string) => void;
  disabled: boolean;
}) {
  return (
    <>
      {connector.options.map((option) => (
        <TextField
          key={option.name}
          select
          label={option.label}
          value={choices[option.name] ?? option.default}
          disabled={disabled}
          onChange={(event) => {
            onChoicesChange({ ...choices, [option.name]: event.target.value });
          }}
        >
          {Object.entries(option.choices).map(([value, choiceLabel]) => (
            <MenuItem key={value} value={value}>
              {choiceLabel}
            </MenuItem>
          ))}
        </TextField>
      ))}
      {connector.methods.length > 0 ? (
        <FormControl disabled={disabled}>
          <FormLabel id={`${connector.id}-methods`}>Sign in with</FormLabel>
          <RadioGroup
            aria-labelledby={`${connector.id}-methods`}
            value={methodId}
            onChange={(event) => {
              onMethodChange(event.target.value);
            }}
          >
            {connector.methods.map((method, index) => {
              const unavailable = connectorMethodUnavailableText(method);
              return (
                <FormControlLabel
                  key={method.id}
                  value={method.id}
                  disabled={!method.available}
                  control={<Radio />}
                  label={
                    <Stack>
                      <span>
                        {connectorMethodLabel(method, connector.label)}
                        {index === 0 && method.available ? " (suggested)" : ""}
                      </span>
                      {unavailable ? (
                        <Typography variant="caption" color="text.secondary">
                          {unavailable}
                        </Typography>
                      ) : null}
                    </Stack>
                  }
                />
              );
            })}
          </RadioGroup>
        </FormControl>
      ) : null}
    </>
  );
}
