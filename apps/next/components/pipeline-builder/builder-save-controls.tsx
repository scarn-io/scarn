"use client";

import { Alert, Button, Stack, TextField } from "@mui/material";
import { useState } from "react";
import type { BuilderSave } from "./use-builder-session";

/**
 * The graph pane's Save: "Saving…" while it posts, "Saved" once the bundle
 * is on or the latest draft is the session's saved state. Disabled until
 * the session holds the bundle shown.
 */
export function BuilderSaveButton({ save }: { save: BuilderSave }) {
  const status = save.state.status;
  const saved =
    status === "saved" || (save.latest?.saved === true && status === "idle");
  const label = status === "saving" ? "Saving…" : saved ? "Saved" : "Save";
  return (
    <Button
      variant="contained"
      disabled={!save.drafted || status === "saving" || saved}
      onClick={save.save}
    >
      {label}
    </Button>
  );
}

function RenameForm({ save, current }: { save: BuilderSave; current: string }) {
  const [key, setKey] = useState(current);
  const trimmed = key.trim();
  return (
    <Stack
      component="form"
      direction="row"
      spacing={1}
      sx={{ mt: 1, alignItems: "center" }}
      onSubmit={(event) => {
        event.preventDefault();
        if (trimmed !== "" && trimmed !== current) save.rename(trimmed);
      }}
    >
      <TextField
        size="small"
        label="New key"
        value={key}
        autoFocus
        onChange={(event) => {
          setKey(event.target.value);
        }}
      />
      <Button
        type="submit"
        size="small"
        variant="outlined"
        disabled={trimmed === "" || trimmed === current}
      >
        Rename to {trimmed === "" ? "…" : trimmed}
      </Button>
    </Stack>
  );
}

function ConflictNotice({
  save,
  message,
  current,
}: {
  save: BuilderSave;
  message: string;
  current: string;
}) {
  const [renaming, setRenaming] = useState(false);
  return (
    <Alert
      severity="warning"
      sx={{ m: 1.5, mb: 0 }}
      action={
        renaming ? undefined : (
          <Button
            color="inherit"
            size="small"
            onClick={() => {
              setRenaming(true);
            }}
          >
            Rename
          </Button>
        )
      }
    >
      {message}
      {renaming ? <RenameForm save={save} current={current} /> : null}
    </Alert>
  );
}

/**
 * What the last save said, under the graph pane's toolbar: a key clash
 * with Rename (which drafts the bundle under the new key), an error, or
 * the warnings of a save that worked.
 */
export function BuilderSaveNotice({ save }: { save: BuilderSave }) {
  const { state } = save;

  if (state.status === "conflict") {
    return (
      <ConflictNotice
        key={`${state.kind}:${state.key}`}
        save={save}
        message={state.message}
        current={state.key}
      />
    );
  }
  if (state.status === "error") {
    return (
      <Alert severity="error" sx={{ m: 1.5, mb: 0 }}>
        {state.message}
      </Alert>
    );
  }
  if (state.status === "saved" && state.result.warnings.length > 0) {
    return (
      <Alert severity="warning" sx={{ m: 1.5, mb: 0 }}>
        {state.result.warnings.join(" ")}
      </Alert>
    );
  }
  return null;
}
