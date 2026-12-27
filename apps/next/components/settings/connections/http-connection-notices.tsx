"use client";

import {
  Alert,
  FormControlLabel,
  Stack,
  Switch,
  Typography,
} from "@mui/material";
import type {
  HttpConnectionContract,
  ManagedConnectionContract,
} from "@scarn/api/frontend-contracts";
import { httpOperationReadOnly } from "@scarn/sdk/connectors";
import type { EditableHttpOperation } from "./http-operation-draft";

/**
 * What the last save attempt said: the error with any operation problems,
 * or the saved connection's warnings and a catalog connector that fits.
 */
export function HttpSaveOutcome({
  error,
  problems,
  saved,
  keyRejectedAt,
}: {
  error: string | null;
  problems: string[];
  saved: HttpConnectionContract | null;
  keyRejectedAt: string | null | undefined;
}) {
  return (
    <>
      {error ? (
        <Alert severity="error">
          {error}
          {problems.length > 0 ? (
            <ul aria-label="Operation problems">
              {problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          ) : null}
        </Alert>
      ) : null}
      {saved ? (
        <Alert severity="success">
          Saved {saved.name}. Try an operation below before a run relies on it.
        </Alert>
      ) : null}
      {saved?.warnings.length ? (
        <Alert severity="warning">
          <ul aria-label="Save warnings" style={{ margin: 0 }}>
            {saved.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
      {saved?.suggestedConnector ? (
        <Alert severity="info">
          Scarn has a {saved.suggestedConnector.label} connector for this API.
          It is usually easier to set up and maintained for you; this custom
          connection still works.
        </Alert>
      ) : null}
      {keyRejectedAt ? (
        <Alert severity="error">
          The API rejected the key on {new Date(keyRejectedAt).toLocaleString()}
          . Save a new key.
        </Alert>
      ) : null}
    </>
  );
}

/**
 * The read-only switch, naming the write operations it holds back or
 * serves, and the generic request tool switch.
 */
export function HttpAccessSwitches({
  operations,
  readOnly,
  requestTool,
  disabled,
  onReadOnlyChange,
  onRequestToolChange,
}: {
  operations: readonly EditableHttpOperation[];
  readOnly: boolean;
  requestTool: boolean;
  disabled: boolean;
  onReadOnlyChange: (readOnly: boolean) => void;
  onRequestToolChange: (requestTool: boolean) => void;
}) {
  const writes = operations.filter(
    (operation) => !httpOperationReadOnly(operation),
  );
  return (
    <Stack spacing={0.5}>
      <FormControlLabel
        control={
          <Switch
            checked={readOnly}
            disabled={disabled}
            onChange={(event) => {
              onReadOnlyChange(event.target.checked);
            }}
          />
        }
        label="Read-only: serve only operations that don't change anything"
      />
      <Typography
        variant="caption"
        color="text.secondary"
        aria-label="Write operations"
      >
        {writes.length === 0
          ? "Every operation is read-only."
          : `${readOnly ? "Turning this off also serves" : "Also serving"}: ${writes
              .map(
                (operation) =>
                  `${operation.name} (${operation.method} ${operation.path})`,
              )
              .join(", ")}`}
      </Typography>
      <FormControlLabel
        control={
          <Switch
            checked={requestTool}
            disabled={disabled}
            onChange={(event) => {
              onRequestToolChange(event.target.checked);
            }}
          />
        }
        label="Offer a generic http_request tool for endpoints not listed"
      />
    </Stack>
  );
}

/** The operations a connection serves now, so only those can be tried. */
export const servedOperationNames = (
  connection: ManagedConnectionContract | undefined,
): Set<string> => {
  const http = connection?.http;
  if (!http) return new Set();
  return new Set(
    http.operations
      .filter((operation) => !http.readOnly || httpOperationReadOnly(operation))
      .map((operation) => operation.name),
  );
};
