"use client";

import { useState } from "react";
import { DialogContentText } from "@mui/material";
import type { UserSecretContract } from "@scarn/core/secrets/secret/contracts/secret-contracts";
import { NameField, TokenField } from "./api-key-form-shared";
import {
  NAME_HELPER_TEXT,
  NAME_PLACEHOLDER,
  SecretFormDialog,
  type DialogStateProps,
} from "./project-secrets-panel-dialogs";

/** The value field is cleared as the request starts, so it never outlives the request. */
export function AddUserSecretDialog({
  onConfirm,
  ...props
}: DialogStateProps & {
  onConfirm: (body: { name: string; value: string }) => void;
}) {
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const canSubmit = name.trim().length > 0 && value.trim().length > 0;

  return (
    <SecretFormDialog
      {...props}
      title="Add secret"
      submitLabel="Save secret"
      canSubmit={canSubmit}
      onSubmit={() => {
        const body = { name: name.trim(), value };
        setValue("");
        onConfirm(body);
      }}
    >
      <NameField
        placeholder={NAME_PLACEHOLDER}
        value={name}
        onChange={setName}
        helperText={NAME_HELPER_TEXT}
        autoFocus
      />
      <TokenField label="Value" value={value} onChange={setValue} />
    </SecretFormDialog>
  );
}

export function RenameUserSecretDialog({
  secret,
  onConfirm,
  ...props
}: DialogStateProps & {
  secret: UserSecretContract;
  onConfirm: (name: string) => void;
}) {
  const [name, setName] = useState(secret.name);
  const trimmed = name.trim();

  return (
    <SecretFormDialog
      {...props}
      title={`Rename ${secret.name}`}
      submitLabel="Rename"
      canSubmit={trimmed.length > 0 && trimmed !== secret.name}
      onSubmit={() => {
        onConfirm(trimmed);
      }}
    >
      <NameField
        placeholder={NAME_PLACEHOLDER}
        value={name}
        onChange={setName}
        helperText={NAME_HELPER_TEXT}
        autoFocus
      />
    </SecretFormDialog>
  );
}

export function DeleteUserSecretDialog({
  secret,
  onConfirm,
  ...props
}: DialogStateProps & {
  secret: UserSecretContract;
  onConfirm: () => void;
}) {
  return (
    <SecretFormDialog
      {...props}
      title={`Delete ${secret.name}?`}
      submitLabel="Delete"
      submitColor="error"
      canSubmit
      onSubmit={onConfirm}
    >
      <DialogContentText>
        The saved value is gone for good. This can&apos;t be undone.
      </DialogContentText>
    </SecretFormDialog>
  );
}
