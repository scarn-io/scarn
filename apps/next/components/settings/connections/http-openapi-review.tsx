"use client";

import { useState } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  List,
  ListItem,
  ListItemText,
  Stack,
  Typography,
} from "@mui/material";
import type { OpenApiImport } from "@scarn/sdk/connectors";
import {
  DROPPED_KIND_LABELS,
  isOAuthAuthHint,
  usableAuthHint,
} from "./http-openapi-import-model";

export type OpenApiApplyMode = "replace" | "append";

const templateText = (hint: NonNullable<ReturnType<typeof usableAuthHint>>) =>
  [
    ...Object.entries(hint.headers ?? {}).map(
      ([name, template]) => `${name}: ${template}`,
    ),
    ...Object.entries(hint.query ?? {}).map(
      ([name, template]) => `?${name}=${template}`,
    ),
  ].join(", ");

/**
 * What an OpenAPI import found, before anything reaches the form (ADR 0040,
 * decisions 20, 22 to 24): the operation count, warnings, everything left
 * out and why, and the spec's sign-in suggestions. Applying replaces or adds
 * to the form's operations; the form still has to be saved.
 */
export function OpenApiImportReview({
  result,
  hasOperations,
  baseUrlEmpty,
  disabled,
  onApply,
}: {
  result: OpenApiImport;
  hasOperations: boolean;
  baseUrlEmpty: boolean;
  disabled: boolean;
  onApply: (mode: OpenApiApplyMode, options: { applyAuth: boolean }) => void;
}) {
  const hint = usableAuthHint(result.authHints);
  const [applyAuth, setApplyAuth] = useState(hint !== undefined);
  const count = result.operations.length;

  return (
    <Stack spacing={1.5} aria-label="Import review" role="region">
      <Typography variant="body2">
        {String(count)} operation{count === 1 ? "" : "s"} from{" "}
        <code>{result.baseUrl}</code>
        {baseUrlEmpty ? " (also used as the base URL)" : ""}.
      </Typography>
      {result.warnings.length > 0 ? (
        <Alert severity="warning">
          <Typography variant="subtitle2">Warnings</Typography>
          <List dense disablePadding aria-label="Warnings">
            {result.warnings.map((warning) => (
              <ListItem key={warning} disableGutters>
                <ListItemText primary={warning} />
              </ListItem>
            ))}
          </List>
        </Alert>
      ) : null}
      {result.dropped.length > 0 ? (
        <Box>
          <Typography variant="subtitle2">
            Left out ({String(result.dropped.length)})
          </Typography>
          <List dense disablePadding aria-label="Left out">
            {result.dropped.map((item, index) => (
              <ListItem key={`${item.kind}:${item.at}:${String(index)}`}>
                <ListItemText
                  primary={
                    <>
                      {DROPPED_KIND_LABELS[item.kind] ?? item.kind}:{" "}
                      <code>{item.at}</code>
                    </>
                  }
                  secondary={item.reason}
                />
              </ListItem>
            ))}
          </List>
        </Box>
      ) : null}
      {result.authHints.length > 0 ? (
        <Box>
          <Typography variant="subtitle2">Sign-in suggestions</Typography>
          <List dense disablePadding aria-label="Sign-in suggestions">
            {result.authHints.map((item) => (
              <ListItem key={item.scheme}>
                <ListItemText
                  primary={item.scheme}
                  secondary={item.description}
                />
              </ListItem>
            ))}
          </List>
          {hint ? (
            <FormControlLabel
              control={
                <Checkbox
                  size="small"
                  checked={applyAuth}
                  disabled={disabled}
                  onChange={(event) => {
                    setApplyAuth(event.target.checked);
                  }}
                />
              }
              label={
                isOAuthAuthHint(hint)
                  ? `Sign in with ${hint.scheme} (OAuth 2: ${hint.oauth2.authorizationUrl})`
                  : `Use ${hint.scheme} for the key (${templateText(hint)})`
              }
            />
          ) : null}
        </Box>
      ) : null}
      <Stack direction="row" spacing={1}>
        <Button
          variant="contained"
          size="small"
          disabled={disabled}
          onClick={() => {
            onApply("replace", { applyAuth: hint !== undefined && applyAuth });
          }}
        >
          {hasOperations ? "Replace operations" : "Use these operations"}
        </Button>
        {hasOperations ? (
          <Button
            variant="outlined"
            size="small"
            disabled={disabled}
            onClick={() => {
              onApply("append", { applyAuth: hint !== undefined && applyAuth });
            }}
          >
            Add to operations
          </Button>
        ) : null}
      </Stack>
    </Stack>
  );
}
