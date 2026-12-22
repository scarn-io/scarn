"use client";

import { useState } from "react";
import {
  DialogContentText,
  List,
  ListItem,
  ListItemText,
  TextField,
} from "@mui/material";
import {
  SecretFormDialog,
  type DialogStateProps,
} from "../project-secrets-panel-dialogs";
import { formatBytes } from "../usage-metric";
import type { WriteTarget } from "./files-upload";

/** Where an upload goes: a folder, and a file name when there is one file. */
export type UploadDestination = { folder: string; name: string | null };

const MAX_LISTED = 8;

function PathList({ items }: { items: { key: string; text: string }[] }) {
  const shown = items.slice(0, MAX_LISTED);
  const more = items.length - shown.length;
  return (
    <List dense disablePadding>
      {shown.map((item) => (
        <ListItem key={item.key} disableGutters>
          <ListItemText
            primary={item.text}
            slotProps={{ primary: { sx: { fontFamily: "monospace" } } }}
          />
        </ListItem>
      ))}
      {more > 0 ? (
        <ListItem disableGutters>
          <ListItemText primary={`and ${String(more)} more`} />
        </ListItem>
      ) : null}
    </List>
  );
}

/**
 * Confirms an upload and where it goes. The folder field takes any path;
 * a folder that doesn't exist yet is created by uploading into it.
 */
export function UploadDialog({
  files,
  folder,
  onConfirm,
  ...props
}: DialogStateProps & {
  files: File[];
  folder: string;
  onConfirm: (destination: UploadDestination) => void;
}) {
  const single = files.length === 1 ? files[0] : undefined;
  const [target, setTarget] = useState(folder);
  const [name, setName] = useState(single?.name ?? "");
  const canSubmit =
    target.trim().length > 0 &&
    (single === undefined || name.trim().length > 0);

  return (
    <SecretFormDialog
      {...props}
      title={
        single
          ? `Upload ${single.name}`
          : `Upload ${String(files.length)} files`
      }
      maxWidth="sm"
      submitLabel="Upload"
      canSubmit={canSubmit}
      onSubmit={() => {
        onConfirm({
          folder: target.trim(),
          name: single === undefined ? null : name.trim(),
        });
      }}
    >
      <TextField
        label="Folder"
        value={target}
        onChange={(event) => {
          setTarget(event.target.value);
        }}
        fullWidth
        helperText="Type a new folder name to create it, like /reports/2026."
        slotProps={{ htmlInput: { spellCheck: false } }}
      />
      {single ? (
        <TextField
          label="File name"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
          fullWidth
          slotProps={{ htmlInput: { spellCheck: false } }}
        />
      ) : (
        <PathList
          items={files.map((file, index) => ({
            key: `${String(index)}:${file.name}`,
            text: `${file.name} (${formatBytes(file.size)})`,
          }))}
        />
      )}
    </SecretFormDialog>
  );
}

/** Asks before uploads (or a save) replace files that are already there. */
export function OverwriteDialog({
  paths,
  onConfirm,
  verb = "Uploading",
  ...props
}: DialogStateProps & {
  paths: string[];
  onConfirm: () => void;
  verb?: "Uploading" | "Saving";
}) {
  const one = paths.length === 1;
  return (
    <SecretFormDialog
      {...props}
      title={
        one ? "Replace the file?" : `Replace ${String(paths.length)} files?`
      }
      submitLabel="Replace"
      submitColor="error"
      canSubmit
      onSubmit={onConfirm}
    >
      <DialogContentText>
        {one
          ? "A file is already at this path."
          : "Files are already at these paths."}{" "}
        {verb} replaces {one ? "it" : "them"}; the old version can&apos;t be
        recovered. If someone changes {one ? "it" : "one"} first, it isn&apos;t
        replaced.
      </DialogContentText>
      <PathList items={paths.map((path) => ({ key: path, text: path }))} />
    </SecretFormDialog>
  );
}

/**
 * Renames or moves a file or folder through its path. A folder moves with
 * everything in it, and nothing already at the new path is replaced.
 */
export function MoveDialog({
  target,
  onConfirm,
  ...props
}: DialogStateProps & {
  target: WriteTarget;
  onConfirm: (to: string) => void;
}) {
  const [to, setTo] = useState(target.path);
  const trimmed = to.trim();
  return (
    <SecretFormDialog
      {...props}
      title={`Rename or move ${target.name}`}
      maxWidth="sm"
      submitLabel="Move"
      canSubmit={trimmed.length > 0 && trimmed !== target.path}
      onSubmit={() => {
        onConfirm(trimmed);
      }}
    >
      <TextField
        label="Path"
        value={to}
        onChange={(event) => {
          setTo(event.target.value);
        }}
        fullWidth
        autoFocus
        helperText={
          target.type === "folder"
            ? "Moves the folder and everything in it. Folders in the path that don't exist yet are created."
            : "Change the name to rename it, or the folders to move it. Folders that don't exist yet are created."
        }
        slotProps={{ htmlInput: { spellCheck: false } }}
      />
    </SecretFormDialog>
  );
}

export function DeleteFilesDialog({
  targets,
  onConfirm,
  ...props
}: DialogStateProps & {
  targets: WriteTarget[];
  onConfirm: () => void;
}) {
  const [only] = targets;
  return (
    <SecretFormDialog
      {...props}
      title={
        targets.length === 1 && only
          ? `Delete ${only.name}?`
          : `Delete ${String(targets.length)} files?`
      }
      submitLabel="Delete"
      submitColor="error"
      canSubmit
      onSubmit={onConfirm}
    >
      <DialogContentText>
        Code steps that read {targets.length === 1 ? "it" : "them"} will find
        nothing. This can&apos;t be undone.
      </DialogContentText>
      <PathList
        items={targets.map((target) => ({
          key: target.path,
          text: target.path,
        }))}
      />
    </SecretFormDialog>
  );
}
