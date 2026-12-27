"use client";

import { useState } from "react";
import {
  Alert,
  Box,
  Button,
  FormControlLabel,
  MenuItem,
  Stack,
  Switch,
  TextField,
} from "@mui/material";
import type { HttpOperationProblemsOptions } from "@scarn/sdk/connectors";
import {
  HTTP_METHODS,
  draftFromOperation,
  emptyOperationDraft,
  operationFromDraft,
  type EditableHttpOperation,
  type HttpOperationDraft,
} from "./http-operation-draft";

/** Adds or changes one operation; `onDone` gets it once it passes the SDK's checks. */
export function HttpOperationEditor({
  operation,
  otherNames,
  problemsOptions,
  onDone,
  onCancel,
}: {
  operation: EditableHttpOperation | null;
  otherNames: string[];
  problemsOptions: HttpOperationProblemsOptions;
  onDone: (operation: EditableHttpOperation) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<HttpOperationDraft>(() =>
    operation ? draftFromOperation(operation) : emptyOperationDraft(),
  );
  const [problems, setProblems] = useState<string[]>([]);
  const change = (next: Partial<HttpOperationDraft>) => {
    setDraft((current) => ({ ...current, ...next }));
  };
  const done = () => {
    const result = operationFromDraft(draft, problemsOptions);
    if (!result.ok) {
      setProblems(result.problems);
      return;
    }
    if (otherNames.includes(result.operation.name)) {
      setProblems([`Another operation is named ${result.operation.name}`]);
      return;
    }
    onDone(result.operation);
  };
  return (
    <Box
      role="group"
      aria-label={operation ? `Edit ${operation.name}` : "New operation"}
      sx={{ border: 1, borderColor: "divider", borderRadius: 1.5, p: 2 }}
    >
      <Stack spacing={1.5}>
        {problems.length > 0 ? (
          <Alert severity="error">
            {problems.map((problem) => (
              <div key={problem}>{problem}</div>
            ))}
          </Alert>
        ) : null}
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
          <TextField
            size="small"
            label="Tool name"
            value={draft.name}
            helperText="snake_case, e.g. list_invoices"
            sx={{ flex: 2 }}
            onChange={(event) => {
              change({ name: event.target.value });
            }}
          />
          <TextField
            select
            size="small"
            label="Method"
            value={draft.method}
            sx={{ flex: 1 }}
            onChange={(event) => {
              const method = event.target.value as HttpOperationDraft["method"];
              change({
                method,
                readOnly: method === "GET",
                destructive: method === "DELETE",
              });
            }}
          >
            {HTTP_METHODS.map((method) => (
              <MenuItem key={method} value={method}>
                {method}
              </MenuItem>
            ))}
          </TextField>
        </Stack>
        <TextField
          size="small"
          label="Path"
          value={draft.path}
          helperText="Relative to the base URL; {name} marks a path parameter."
          onChange={(event) => {
            change({ path: event.target.value });
          }}
        />
        <TextField
          size="small"
          label="Description"
          multiline
          minRows={2}
          value={draft.description}
          helperText="What the agent reads to pick this tool. Say what it returns."
          onChange={(event) => {
            change({ description: event.target.value });
          }}
        />
        <Stack direction="row" spacing={2}>
          <FormControlLabel
            control={
              <Switch
                checked={draft.readOnly}
                onChange={(event) => {
                  change({
                    readOnly: event.target.checked,
                    ...(event.target.checked ? { destructive: false } : {}),
                  });
                }}
              />
            }
            label="Read-only"
          />
          <FormControlLabel
            control={
              <Switch
                checked={draft.destructive}
                disabled={draft.readOnly}
                onChange={(event) => {
                  change({ destructive: event.target.checked });
                }}
              />
            }
            label="Destructive"
          />
        </Stack>
        <TextField
          size="small"
          label="Parameters (JSON)"
          multiline
          minRows={3}
          value={draft.params}
          placeholder={
            '{ "query": { "limit": { "type": "integer" } }, "required": [] }'
          }
          helperText="path, query and header: name → JSON Schema. Undeclared path placeholders are strings."
          slotProps={{ htmlInput: { spellCheck: false } }}
          sx={{ "& textarea": { fontFamily: "monospace" } }}
          onChange={(event) => {
            change({ params: event.target.value });
          }}
        />
        <TextField
          size="small"
          label="Body schema (JSON)"
          multiline
          minRows={2}
          value={draft.body}
          disabled={draft.method === "GET"}
          placeholder={'{ "type": "object", "properties": {} }'}
          helperText="A JSON request body's schema; leave empty for none."
          slotProps={{ htmlInput: { spellCheck: false } }}
          sx={{ "& textarea": { fontFamily: "monospace" } }}
          onChange={(event) => {
            change({ body: event.target.value });
          }}
        />
        <Stack direction="row" spacing={1} justifyContent="flex-end">
          <Button onClick={onCancel}>Cancel</Button>
          <Button variant="outlined" onClick={done}>
            Save operation
          </Button>
        </Stack>
      </Stack>
    </Box>
  );
}
