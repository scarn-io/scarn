"use client";

import { useState } from "react";
import {
  Alert,
  Box,
  Button,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import {
  callHttpConnectionTool,
  httpToolResultText,
} from "./http-connection-client";

type TryOutcome =
  | { kind: "result"; isError: boolean; text: string }
  | { kind: "failed"; message: string };

/**
 * Calls one operation of the saved connection through the relay with input
 * typed as JSON, and shows what a run would get back.
 */
export function HttpOperationTry({
  projectId,
  connectionName,
  tool,
  onClose,
}: {
  projectId: string;
  connectionName: string;
  tool: string;
  onClose: () => void;
}) {
  const [input, setInput] = useState("{}");
  const [busy, setBusy] = useState(false);
  const [inputProblem, setInputProblem] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<TryOutcome | null>(null);
  const run = () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(input || "{}");
    } catch {
      setInputProblem("The input isn't valid JSON.");
      return;
    }
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      setInputProblem("The input must be a JSON object.");
      return;
    }
    setInputProblem(null);
    setBusy(true);
    void callHttpConnectionTool(
      projectId,
      connectionName,
      tool,
      parsed as Record<string, unknown>,
    )
      .then((result) => {
        setOutcome(
          result.ok
            ? {
                kind: "result",
                isError: result.result.isError,
                text: httpToolResultText(result.result),
              }
            : { kind: "failed", message: result.message },
        );
      })
      .catch(() => {
        setOutcome({
          kind: "failed",
          message: `Couldn't call ${tool}. Try again.`,
        });
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <Stack
      spacing={1}
      role="group"
      aria-label={`Try ${tool}`}
      sx={{ pl: 2, borderLeft: 2, borderColor: "divider" }}
    >
      <TextField
        size="small"
        label={`${tool} input (JSON)`}
        multiline
        minRows={2}
        value={input}
        error={inputProblem !== null}
        helperText={
          inputProblem ??
          "Calls the saved connection through Scarn, like a run would."
        }
        slotProps={{ htmlInput: { spellCheck: false } }}
        sx={{ "& textarea": { fontFamily: "monospace" } }}
        onChange={(event) => {
          setInput(event.target.value);
        }}
      />
      <Stack direction="row" spacing={1}>
        <Button size="small" variant="outlined" loading={busy} onClick={run}>
          Call {tool}
        </Button>
        <Button size="small" disabled={busy} onClick={onClose}>
          Close
        </Button>
      </Stack>
      {outcome?.kind === "failed" ? (
        <Alert severity="error">{outcome.message}</Alert>
      ) : null}
      {outcome?.kind === "result" ? (
        <Box
          role="status"
          aria-label={outcome.isError ? "Error result" : "Result"}
          sx={{
            border: 1,
            borderColor: outcome.isError ? "error.main" : "divider",
            borderRadius: 1,
            p: 1,
            maxHeight: 240,
            overflow: "auto",
          }}
        >
          {outcome.isError ? (
            <Typography variant="caption" color="error">
              The API answered with an error
            </Typography>
          ) : null}
          <Typography
            component="pre"
            variant="body2"
            sx={{
              m: 0,
              fontFamily: "monospace",
              whiteSpace: "pre-wrap",
              overflowWrap: "anywhere",
            }}
          >
            {outcome.text}
          </Typography>
        </Box>
      ) : null}
    </Stack>
  );
}
