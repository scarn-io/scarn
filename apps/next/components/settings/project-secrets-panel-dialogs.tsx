"use client";

import { useState, type ReactNode } from "react";
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControlLabel,
  Stack,
} from "@mui/material";
import type { ProjectSecretContract } from "@scarn/core/secrets/secret/contracts/project-secret-contracts";
import type { ProjectSecretUserContract } from "@scarn/api/frontend-contracts";
import { NameField, TokenField } from "./api-key-form-shared";

export const NAME_HELPER_TEXT =
  "Uppercase letters, digits and underscores, like DATADOG_API_KEY.";

export const NAME_PLACEHOLDER = "DATADOG_API_KEY";

/** Decision 7: renaming or deleting is allowed, but environments may still use the old name. */
function StartupWarning({ name }: { name: string }) {
  return (
    <Alert severity="warning">
      Environments that use <code>{name}</code> will fail to start on any worker
      that doesn&apos;t set it in its own <code>.scarn/.env</code>.
    </Alert>
  );
}

/** Removing a secret's name breaks the key connections reading it until they're saved again. */
function ConnectionsWarning({
  name,
  usedBy,
}: {
  name: string;
  usedBy: ProjectSecretUserContract[];
}) {
  if (usedBy.length === 0) return null;
  const labels = usedBy.map((user) => user.label).join(", ");
  return (
    <Alert severity="warning">
      {usedBy.length === 1 ? "The connection" : "The connections"} {labels}{" "}
      {usedBy.length === 1 ? "reads" : "read"} <code>{name}</code> and will need
      to be connected again with another secret.
    </Alert>
  );
}

export type DialogStateProps = {
  isSaving: boolean;
  errorMessage: string | null;
  onClose: () => void;
};

/** The dialog + form shell every secret dialog shares (project and user secrets). */
export function SecretFormDialog({
  title,
  submitLabel,
  submitColor = "primary",
  maxWidth = "xs",
  canSubmit,
  isSaving,
  errorMessage,
  onClose,
  onSubmit,
  children,
}: DialogStateProps & {
  title: string;
  /** `null` shows only a "Close" button, for a read-only dialog. */
  submitLabel: string | null;
  submitColor?: "primary" | "error";
  maxWidth?: "xs" | "sm" | "md";
  canSubmit: boolean;
  onSubmit: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog open onClose={onClose} maxWidth={maxWidth} fullWidth>
      <form
        aria-label={title}
        onSubmit={(event) => {
          event.preventDefault();
          if (canSubmit && submitLabel !== null) onSubmit();
        }}
      >
        <DialogTitle>{title}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            {errorMessage ? (
              <Alert severity="error">{errorMessage}</Alert>
            ) : null}
            {children}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>
            {submitLabel === null ? "Close" : "Cancel"}
          </Button>
          {submitLabel === null ? null : (
            <Button
              type="submit"
              variant="contained"
              color={submitColor}
              loading={isSaving}
              disabled={!canSubmit}
            >
              {submitLabel}
            </Button>
          )}
        </DialogActions>
      </form>
    </Dialog>
  );
}

/**
 * The "Can be sent to workers" checkbox, with the warning shown while it is
 * on. Shared by the add dialog and "Change worker access".
 */
export function SendToWorkersField({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <>
      <FormControlLabel
        control={
          <Checkbox
            checked={checked}
            onChange={(event) => {
              onChange(event.target.checked);
            }}
          />
        }
        label="Can be sent to workers"
      />
      {checked ? (
        <Alert severity="warning">
          Workers of anyone with the Write or Admin role can receive this value
          when a step uses it, and an agent on that worker can read it. Prefer a
          connection when the service has one.
        </Alert>
      ) : null}
    </>
  );
}

export type AddProjectSecretBody = {
  name: string;
  value: string;
  sendToWorkers?: boolean;
};

/**
 * The value field is cleared as the request starts, so a value never outlives
 * the request in form state (the same rule as the account API key forms).
 * `allowSendToWorkers` shows the worker access checkbox (project secrets only);
 * the body carries `sendToWorkers` only when it is checked.
 */
export function AddProjectSecretDialog({
  initialName = "",
  allowSendToWorkers = false,
  onConfirm,
  ...props
}: DialogStateProps & {
  initialName?: string;
  allowSendToWorkers?: boolean;
  onConfirm: (body: AddProjectSecretBody) => void;
}) {
  const [name, setName] = useState(initialName);
  const [value, setValue] = useState("");
  const [sendToWorkers, setSendToWorkers] = useState(false);
  const canSubmit = name.trim().length > 0 && value.trim().length > 0;

  return (
    <SecretFormDialog
      {...props}
      title="Add secret"
      submitLabel="Save secret"
      canSubmit={canSubmit}
      onSubmit={() => {
        const body: AddProjectSecretBody = { name: name.trim(), value };
        if (sendToWorkers) body.sendToWorkers = true;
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
      {allowSendToWorkers ? (
        <SendToWorkersField
          checked={sendToWorkers}
          onChange={setSendToWorkers}
        />
      ) : null}
    </SecretFormDialog>
  );
}

export function ReplaceProjectSecretValueDialog({
  secret,
  onConfirm,
  ...props
}: DialogStateProps & {
  secret: ProjectSecretContract;
  onConfirm: (value: string) => void;
}) {
  const [value, setValue] = useState("");

  return (
    <SecretFormDialog
      {...props}
      title={`Replace value of ${secret.name}`}
      submitLabel="Replace value"
      canSubmit={value.trim().length > 0}
      onSubmit={() => {
        const next = value;
        setValue("");
        onConfirm(next);
      }}
    >
      <DialogContentText>
        The current value (ending {secret.lastFour}) is overwritten. Runs that
        start after this use the new value.
      </DialogContentText>
      <TokenField label="New value" value={value} onChange={setValue} />
    </SecretFormDialog>
  );
}

export function RenameProjectSecretDialog({
  secret,
  usedBy = [],
  onConfirm,
  ...props
}: DialogStateProps & {
  secret: ProjectSecretContract;
  usedBy?: ProjectSecretUserContract[];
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
      <StartupWarning name={secret.name} />
      <ConnectionsWarning name={secret.name} usedBy={usedBy} />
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

export function DeleteProjectSecretDialog({
  secret,
  usedBy = [],
  onConfirm,
  ...props
}: DialogStateProps & {
  secret: ProjectSecretContract;
  usedBy?: ProjectSecretUserContract[];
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
      <StartupWarning name={secret.name} />
      <ConnectionsWarning name={secret.name} usedBy={usedBy} />
      <DialogContentText>
        The saved value is gone for good. This can&apos;t be undone.
      </DialogContentText>
    </SecretFormDialog>
  );
}
