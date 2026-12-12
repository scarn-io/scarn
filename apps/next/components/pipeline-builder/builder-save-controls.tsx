"use client";

import { Alert, Button, Stack, TextField } from "@mui/material";
import { useState } from "react";
import type { BuilderKeyClash } from "./builder-save-state";
import type { BuilderSave } from "./use-builder-session";

function KeyForm({ save, current }: { save: BuilderSave; current: string }) {
  const [key, setKey] = useState(current);
  const trimmed = key.trim();
  return (
    <Stack
      component="form"
      direction="row"
      spacing={0.5}
      sx={{ alignItems: "center", flexShrink: 0 }}
      onSubmit={(event) => {
        event.preventDefault();
        if (trimmed !== "" && trimmed !== current) save.setBaseKey(trimmed);
      }}
    >
      <TextField
        size="small"
        label="Key"
        value={key}
        disabled={save.state.status === "saving"}
        onChange={(event) => {
          setKey(event.target.value);
        }}
        slotProps={{ htmlInput: { sx: { py: 0.5, fontSize: 13 } } }}
        sx={{ width: 180 }}
      />
      {trimmed !== current && trimmed !== "" ? (
        <Button type="submit" size="small">
          Set key
        </Button>
      ) : null}
    </Stack>
  );
}

/**
 * The workspace header's Key: the setup's base key, every key Save makes
 * the setup's derives from it. Setting it on a library pick's draft picks
 * the entry again under the new key; otherwise Save uses it.
 */
export function BuilderKeyField({ save }: { save: BuilderSave }) {
  if (save.baseKey === null) return null;
  return <KeyForm key={save.baseKey} save={save} current={save.baseKey} />;
}

const ownerText = (clash: BuilderKeyClash) =>
  clash.owner.kind === "git" ? "in git" : `setup ${clash.owner.key}`;

function KeyTakenNotice({
  save,
  baseKey,
  clashes,
  suggestedBaseKey,
}: {
  save: BuilderSave;
  baseKey: string;
  clashes: BuilderKeyClash[];
  suggestedBaseKey: string | null;
}) {
  return (
    <Alert
      severity="warning"
      sx={{ m: 1.5, mb: 0 }}
      action={
        suggestedBaseKey === null ? undefined : (
          <Button
            color="inherit"
            size="small"
            onClick={() => {
              save.setBaseKey(suggestedBaseKey);
            }}
          >
            Rename to {suggestedBaseKey}
          </Button>
        )
      }
    >
      Saving as {baseKey} would reuse keys the project already has:
      <ul aria-label="Taken keys" style={{ margin: 0, paddingLeft: 20 }}>
        {clashes.map((clash) => (
          <li key={`${clash.definitionKind}:${clash.key}`}>
            {clash.definitionKind} {clash.key} ({ownerText(clash)})
          </li>
        ))}
      </ul>
      {suggestedBaseKey === null ? "Change the Key to save it." : null}
    </Alert>
  );
}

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
 * with Rename (which drafts the bundle under the new key), keys Save would
 * take from git or another setup with Rename to a free base key, an error,
 * or the warnings of a save that worked.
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
  if (state.status === "keyTaken") {
    return (
      <KeyTakenNotice
        save={save}
        baseKey={state.baseKey}
        clashes={state.clashes}
        suggestedBaseKey={state.suggestedBaseKey}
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
