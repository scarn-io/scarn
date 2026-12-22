"use client";

import { useState } from "react";
import { DialogContentText, Stack, TextField, Typography } from "@mui/material";
import type {
  AnyJsonValue,
  StoreEntryContract,
} from "@scarn/api/frontend-contracts";
import {
  formatAbsoluteTime,
  formatRelativeTime,
} from "@/components/work-items/comment-presentation";
import {
  SecretFormDialog,
  type DialogStateProps,
} from "./project-secrets-panel-dialogs";
import { formatBytes } from "./usage-metric";

export const formatStoreValue = (value: AnyJsonValue): string =>
  JSON.stringify(value, null, 2);

type ParsedJson = { ok: true; value: AnyJsonValue } | { ok: false };

const parseJson = (text: string): ParsedJson => {
  try {
    return { ok: true, value: JSON.parse(text) as AnyJsonValue };
  } catch {
    return { ok: false };
  }
};

function EntryFacts({
  entry,
  writer,
}: {
  entry: StoreEntryContract;
  writer: string;
}) {
  const facts: [string, string][] = [
    ["Version", String(entry.version)],
    ["Size", formatBytes(entry.sizeBytes)],
    [
      "Updated",
      `${formatRelativeTime(entry.updatedAt)} by ${writer} (${formatAbsoluteTime(entry.updatedAt)})`,
    ],
    [
      "Expires",
      entry.expiresAt === null ? "Never" : formatAbsoluteTime(entry.expiresAt),
    ],
  ];
  return (
    <Stack spacing={0.5}>
      {facts.map(([label, text]) => (
        <Stack key={label} direction="row" spacing={1}>
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ minWidth: 64 }}
          >
            {label}
          </Typography>
          <Typography variant="body2">{text}</Typography>
        </Stack>
      ))}
    </Stack>
  );
}

/**
 * Shows one entry's value and facts. With `canWrite` the value is an editable
 * JSON field; saving sends the version shown as `ifVersion`.
 */
export function StoreEntryDialog({
  entry,
  writer,
  canWrite,
  onConfirm,
  ...props
}: DialogStateProps & {
  entry: StoreEntryContract;
  writer: string;
  canWrite: boolean;
  onConfirm: (value: AnyJsonValue) => void;
}) {
  const original = formatStoreValue(entry.value);
  const [text, setText] = useState(original);
  const parsed = parseJson(text);
  const changed = text !== original;

  return (
    <SecretFormDialog
      {...props}
      title={`${entry.namespace} / ${entry.key}`}
      maxWidth="sm"
      submitLabel={canWrite ? "Save" : null}
      canSubmit={canWrite && parsed.ok && changed}
      onSubmit={() => {
        if (parsed.ok) onConfirm(parsed.value);
      }}
    >
      <EntryFacts entry={entry} writer={writer} />
      <TextField
        label="Value (JSON)"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
        }}
        multiline
        minRows={6}
        maxRows={20}
        fullWidth
        error={!parsed.ok}
        helperText={
          parsed.ok
            ? canWrite
              ? `Saving writes version ${String(entry.version + 1)}. If someone else changed it first, nothing is overwritten.`
              : undefined
            : "Not valid JSON."
        }
        slotProps={{
          input: {
            readOnly: !canWrite,
            sx: { fontFamily: "monospace", fontSize: 13 },
          },
        }}
      />
    </SecretFormDialog>
  );
}

export function DeleteStoreEntryDialog({
  entry,
  onConfirm,
  ...props
}: DialogStateProps & {
  entry: StoreEntryContract;
  onConfirm: () => void;
}) {
  return (
    <SecretFormDialog
      {...props}
      title={`Delete ${entry.key}?`}
      submitLabel="Delete"
      submitColor="error"
      canSubmit
      onSubmit={onConfirm}
    >
      <DialogContentText>
        Deletes version {entry.version} of <code>{entry.key}</code> from the{" "}
        <code>{entry.namespace}</code> namespace. Code steps that read it will
        find nothing. This can&apos;t be undone.
      </DialogContentText>
    </SecretFormDialog>
  );
}
