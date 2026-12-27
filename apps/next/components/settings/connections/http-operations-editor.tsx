"use client";

import { Fragment, useState } from "react";
import {
  Alert,
  Button,
  Chip,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import {
  HTTP_OPERATIONS_WARNING_THRESHOLD,
  MAX_HTTP_OPERATIONS,
  httpOperationDestructive,
  httpOperationReadOnly,
  type HttpOperationProblemsOptions,
} from "@scarn/sdk/connectors";
import type { EditableHttpOperation } from "./http-operation-draft";
import { HttpOperationEditor } from "./http-operation-editor";
import { HttpOperationTry } from "./http-operation-try";

type Editing = { index: number | null } | null;

const WRAPPING_CODE_CELL = {
  fontFamily: "monospace",
  overflowWrap: "anywhere",
} as const;

/**
 * The operations table: add, edit, remove and (once saved) try each one.
 * `tryable` names the operations the saved connection serves.
 */
export function HttpOperationsEditor({
  projectId,
  operations,
  onChange,
  problemsOptions,
  tryConnectionName,
  tryable,
  disabled,
}: {
  projectId: string;
  operations: EditableHttpOperation[];
  onChange: (operations: EditableHttpOperation[]) => void;
  problemsOptions: HttpOperationProblemsOptions;
  tryConnectionName: string | null;
  tryable: ReadonlySet<string>;
  disabled: boolean;
}) {
  const [editing, setEditing] = useState<Editing>(null);
  const [trying, setTrying] = useState<string | null>(null);
  const editor = (index: number | null) => (
    <HttpOperationEditor
      key={index ?? "new"}
      operation={index === null ? null : (operations[index] ?? null)}
      otherNames={operations
        .filter((_, at) => at !== index)
        .map((operation) => operation.name)}
      problemsOptions={problemsOptions}
      onCancel={() => {
        setEditing(null);
      }}
      onDone={(operation) => {
        onChange(
          index === null
            ? [...operations, operation]
            : operations.map((item, at) => (at === index ? operation : item)),
        );
        setEditing(null);
      }}
    />
  );
  return (
    <Stack spacing={1} role="group" aria-label="Operations">
      <Typography variant="subtitle2">Operations</Typography>
      <Typography variant="caption" color="text.secondary">
        Each operation is a tool the agent can call.
      </Typography>
      {operations.length > HTTP_OPERATIONS_WARNING_THRESHOLD ? (
        <Alert severity="warning">
          {operations.length} operations. Agents choose tools badly from more
          than {HTTP_OPERATIONS_WARNING_THRESHOLD}; consider splitting them
          across connections (e.g. &quot;Acme billing&quot; and &quot;Acme
          users&quot;).
        </Alert>
      ) : null}
      {operations.length > 0 ? (
        <Table
          size="small"
          aria-label="Operations list"
          sx={{ tableLayout: "fixed", width: "100%" }}
        >
          <TableHead>
            <TableRow>
              <TableCell sx={{ width: "35%" }}>Tool</TableCell>
              <TableCell>Request</TableCell>
              <TableCell align="right" sx={{ width: 232 }}>
                Actions
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {operations.map((operation, index) => (
              <Fragment key={`${operation.name}-${String(index)}`}>
                <TableRow>
                  <TableCell sx={WRAPPING_CODE_CELL}>
                    {operation.name}
                    {httpOperationReadOnly(operation) ? null : (
                      <Chip
                        size="small"
                        variant="outlined"
                        color={
                          httpOperationDestructive(operation)
                            ? "error"
                            : "warning"
                        }
                        label={
                          httpOperationDestructive(operation)
                            ? "Destructive"
                            : "Write"
                        }
                        sx={{ ml: 1 }}
                      />
                    )}
                  </TableCell>
                  <TableCell sx={WRAPPING_CODE_CELL}>
                    {operation.method} {operation.path}
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                    <Button
                      size="small"
                      aria-label={`Try ${operation.name}`}
                      disabled={
                        disabled ||
                        tryConnectionName === null ||
                        !tryable.has(operation.name)
                      }
                      onClick={() => {
                        setTrying(
                          trying === operation.name ? null : operation.name,
                        );
                      }}
                    >
                      Try
                    </Button>
                    <Button
                      size="small"
                      aria-label={`Edit ${operation.name}`}
                      disabled={disabled}
                      onClick={() => {
                        setEditing({ index });
                      }}
                    >
                      Edit
                    </Button>
                    <Button
                      size="small"
                      color="error"
                      aria-label={`Remove ${operation.name}`}
                      disabled={disabled}
                      onClick={() => {
                        onChange(operations.filter((_, at) => at !== index));
                        if (editing?.index === index) setEditing(null);
                      }}
                    >
                      Remove
                    </Button>
                  </TableCell>
                </TableRow>
                {editing?.index === index ||
                (trying === operation.name && tryConnectionName) ? (
                  <TableRow>
                    <TableCell colSpan={3}>
                      {editing?.index === index ? editor(index) : null}
                      {trying === operation.name && tryConnectionName ? (
                        <HttpOperationTry
                          projectId={projectId}
                          connectionName={tryConnectionName}
                          tool={operation.name}
                          onClose={() => {
                            setTrying(null);
                          }}
                        />
                      ) : null}
                    </TableCell>
                  </TableRow>
                ) : null}
              </Fragment>
            ))}
          </TableBody>
        </Table>
      ) : (
        <Typography variant="body2" color="text.secondary">
          No operations yet.
        </Typography>
      )}
      {editing?.index === null ? editor(null) : null}
      {tryConnectionName === null && operations.length > 0 ? (
        <Typography variant="caption" color="text.secondary">
          Save the connection to try its operations.
        </Typography>
      ) : null}
      <Button
        size="small"
        sx={{ alignSelf: "flex-start" }}
        disabled={
          disabled ||
          editing !== null ||
          operations.length >= MAX_HTTP_OPERATIONS
        }
        onClick={() => {
          setEditing({ index: null });
        }}
      >
        Add operation
      </Button>
    </Stack>
  );
}
