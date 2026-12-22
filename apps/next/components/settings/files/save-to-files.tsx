"use client";

import { useState } from "react";
import { Alert, Button, IconButton, TextField, Tooltip } from "@mui/material";
import SaveAltIcon from "@mui/icons-material/SaveAlt";
import { SecretFormDialog } from "../project-secrets-panel-dialogs";
import { OverwriteDialog } from "./files-write-dialogs";
import {
  defaultSaveDestination,
  type SaveSource,
  type SaveToFiles,
} from "./use-save-to-files";

/** Why saving is off here, or null when the viewer can save. */
export type SaveDisabledReason = string | null;

export const SAVE_NO_PERMISSION =
  "You need permission to write files in this project.";
export const SAVE_EXPIRED = "This output has expired; there's nothing to save.";

/**
 * Save to Files on one run output: an icon on a `/runs` row, or a button in
 * the drawer and on the artifact page. Disabled, with the reason as a
 * tooltip, without `files:write` or once the output has expired.
 */
export function SaveToFilesAction({
  source,
  disabledReason,
  onSave,
  variant = "icon",
}: {
  source: SaveSource;
  disabledReason: SaveDisabledReason;
  onSave: () => void;
  variant?: "icon" | "button";
}) {
  const disabled = disabledReason !== null;
  const label =
    source.kind === "bundle"
      ? `Save bundle ${source.name} to Files`
      : `Save ${source.name} to Files`;
  if (variant === "button") {
    const button = (
      <Button
        size="small"
        variant="outlined"
        startIcon={<SaveAltIcon fontSize="inherit" />}
        disabled={disabled}
        onClick={onSave}
        aria-label={label}
      >
        {source.kind === "bundle" ? "Save bundle to Files" : "Save to Files"}
      </Button>
    );
    return disabled ? (
      <Tooltip title={disabledReason}>
        <span>{button}</span>
      </Tooltip>
    ) : (
      button
    );
  }
  return (
    <Tooltip title={disabledReason ?? "Save to Files"}>
      <span>
        <IconButton
          size="small"
          aria-label={label}
          disabled={disabled}
          onClick={onSave}
        >
          <SaveAltIcon fontSize="small" />
        </IconButton>
      </span>
    </Tooltip>
  );
}

function DestinationDialog({
  source,
  saves,
}: {
  source: SaveSource;
  saves: SaveToFiles;
}) {
  const [destination, setDestination] = useState(
    defaultSaveDestination(source),
  );
  const trimmed = destination.trim();
  return (
    <SecretFormDialog
      isSaving={saves.isSaving}
      errorMessage={saves.errorMessage}
      onClose={saves.close}
      title={
        source.kind === "bundle"
          ? `Save bundle ${source.name} to Files`
          : `Save ${source.name} to Files`
      }
      maxWidth="sm"
      submitLabel="Save"
      canSubmit={trimmed.length > 0}
      onSubmit={() => {
        void saves.save(source, trimmed);
      }}
    >
      <TextField
        label={source.kind === "bundle" ? "Folder" : "Path"}
        value={destination}
        onChange={(event) => {
          setDestination(event.target.value);
        }}
        fullWidth
        autoFocus
        helperText={
          source.kind === "bundle"
            ? "Its files are copied under this folder, keeping their paths. Kept until someone deletes them."
            : "End it with / to keep the file name in that folder. The copy is kept until someone deletes it."
        }
        slotProps={{ htmlInput: { spellCheck: false } }}
      />
    </SecretFormDialog>
  );
}

/** The open Save to Files dialog, if any, and the result of the last save. */
export function SaveToFilesDialogs({ saves }: { saves: SaveToFiles }) {
  const { dialog } = saves;
  if (dialog === null) return null;
  if (dialog.kind === "destination") {
    return (
      <DestinationDialog
        key={`${dialog.source.kind}:${dialog.source.id}`}
        source={dialog.source}
        saves={saves}
      />
    );
  }
  return (
    <OverwriteDialog
      isSaving={saves.isSaving}
      errorMessage={saves.errorMessage}
      onClose={saves.close}
      verb="Saving"
      paths={[dialog.path]}
      onConfirm={() => {
        void saves.replace(dialog);
      }}
    />
  );
}

/** The success or error left after a Save to Files dialog closes. */
export function SaveToFilesAlerts({ saves }: { saves: SaveToFiles }) {
  return (
    <>
      {saves.successMessage ? (
        <Alert severity="success">{saves.successMessage}</Alert>
      ) : null}
      {saves.dialog === null && saves.errorMessage ? (
        <Alert severity="error">{saves.errorMessage}</Alert>
      ) : null}
    </>
  );
}
