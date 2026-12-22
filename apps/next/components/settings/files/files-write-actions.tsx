"use client";

import { useRef, useState, type ReactNode } from "react";
import { Box, Button, IconButton, Tooltip, Typography } from "@mui/material";
import DeleteIcon from "@mui/icons-material/Delete";
import DriveFileMoveOutlinedIcon from "@mui/icons-material/DriveFileMoveOutlined";
import UploadIcon from "@mui/icons-material/Upload";
import type { WriteTarget } from "./files-upload";
import {
  DeleteFilesDialog,
  MoveDialog,
  OverwriteDialog,
  UploadDialog,
} from "./files-write-dialogs";
import type { FilesWrites } from "./use-files-writes";

/** Why writing is off here, or null when the viewer can write. */
export type ReadOnlyReason = string | null;

function Disableable({
  reason,
  children,
}: {
  reason: ReadOnlyReason;
  children: ReactNode;
}) {
  return reason === null ? (
    children
  ) : (
    <Tooltip title={reason}>
      <span>{children}</span>
    </Tooltip>
  );
}

/** Upload (through a file picker) and, with files selected, Delete. */
export function FilesToolbarActions({
  readOnly,
  selected,
  onUpload,
  onDeleteSelected,
}: {
  readOnly: ReadOnlyReason;
  selected: number;
  onUpload: (files: File[]) => void;
  onDeleteSelected: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      {selected > 0 && readOnly === null ? (
        <Button
          color="error"
          startIcon={<DeleteIcon />}
          onClick={onDeleteSelected}
        >
          Delete {selected} selected
        </Button>
      ) : null}
      <Disableable reason={readOnly}>
        <Button
          variant="contained"
          startIcon={<UploadIcon />}
          disabled={readOnly !== null}
          onClick={() => input.current?.click()}
        >
          Upload
        </Button>
      </Disableable>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label="Files to upload"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          if (files.length > 0) onUpload(files);
        }}
      />
    </>
  );
}

/** Rename or move, and delete for a file, on one row or in the drawer. */
export function TargetActions({
  target,
  readOnly,
  onMove,
  onDelete,
  variant = "icons",
}: {
  target: WriteTarget;
  readOnly: ReadOnlyReason;
  onMove: () => void;
  onDelete: () => void;
  variant?: "icons" | "buttons";
}) {
  const disabled = readOnly !== null;
  const moveLabel = `Rename or move ${target.name}`;
  const deleteLabel = `Delete ${target.name}`;
  if (variant === "buttons") {
    return (
      <>
        <Disableable reason={readOnly}>
          <Button
            startIcon={<DriveFileMoveOutlinedIcon />}
            disabled={disabled}
            onClick={onMove}
          >
            Rename or move
          </Button>
        </Disableable>
        {target.type === "file" ? (
          <Disableable reason={readOnly}>
            <Button
              color="error"
              startIcon={<DeleteIcon />}
              disabled={disabled}
              onClick={onDelete}
            >
              Delete
            </Button>
          </Disableable>
        ) : null}
      </>
    );
  }
  return (
    <>
      <Tooltip title={readOnly ?? "Rename or move"}>
        <span>
          <IconButton
            size="small"
            aria-label={moveLabel}
            disabled={disabled}
            onClick={onMove}
          >
            <DriveFileMoveOutlinedIcon fontSize="small" />
          </IconButton>
        </span>
      </Tooltip>
      {target.type === "file" ? (
        <Tooltip title={readOnly ?? "Delete"}>
          <span>
            <IconButton
              size="small"
              color="error"
              aria-label={deleteLabel}
              disabled={disabled}
              onClick={onDelete}
            >
              <DeleteIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
      ) : null}
    </>
  );
}

/** Files dropped anywhere on it start an upload into the current folder. */
export function FilesDropZone({
  enabled,
  onDropFiles,
  children,
}: {
  enabled: boolean;
  onDropFiles: (files: File[]) => void;
  children: ReactNode;
}) {
  const [isOver, setIsOver] = useState(false);
  const hasFiles = (event: React.DragEvent) =>
    enabled && event.dataTransfer.types.includes("Files");
  return (
    <Box
      data-testid="files-drop-zone"
      onDragOver={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setIsOver(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
          return;
        }
        setIsOver(false);
      }}
      onDrop={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setIsOver(false);
        const files = [...event.dataTransfer.files];
        if (files.length > 0) onDropFiles(files);
      }}
      sx={{
        position: "relative",
        borderRadius: 1,
        outline: isOver ? "2px dashed" : "none",
        outlineColor: "primary.main",
        outlineOffset: 4,
      }}
    >
      {children}
      {isOver ? (
        <Typography
          variant="body2"
          color="primary"
          sx={{ position: "absolute", bottom: -28, left: 0 }}
        >
          Drop to upload into this folder
        </Typography>
      ) : null}
    </Box>
  );
}

/** The open write dialog, if any. */
export function FilesWriteDialogs({ writes }: { writes: FilesWrites }) {
  const { dialog } = writes;
  const state = {
    isSaving: writes.isSaving,
    errorMessage: writes.errorMessage,
    onClose: writes.close,
  };
  if (dialog === null) return null;
  switch (dialog.kind) {
    case "upload":
      return (
        <UploadDialog
          key={dialog.files.map((file) => file.name).join("\n")}
          {...state}
          files={dialog.files}
          folder={dialog.folder}
          onConfirm={(destination) => {
            void writes.upload(dialog.files, destination);
          }}
        />
      );
    case "overwrite":
      return (
        <OverwriteDialog
          {...state}
          paths={dialog.uploads.map((upload) => upload.path)}
          onConfirm={() => {
            void writes.overwrite(dialog.uploads);
          }}
        />
      );
    case "move":
      return (
        <MoveDialog
          key={dialog.target.path}
          {...state}
          target={dialog.target}
          onConfirm={(to) => {
            void writes.move(dialog.target, to);
          }}
        />
      );
    case "delete":
      return (
        <DeleteFilesDialog
          {...state}
          targets={dialog.targets}
          onConfirm={() => {
            void writes.remove(dialog.targets);
          }}
        />
      );
  }
}
