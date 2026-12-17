"use client";

import { useEffect, useState } from "react";
import {
  FormControlLabel,
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type {
  ManagedKeyConnectionContract,
  ProjectConnectorContract,
  ProjectConnectorMethodContract,
} from "@scarn/api/frontend-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { apiErrorCode, parseApiError } from "@/app/_lib/api-error";

/**
 * Where one field of a key connection takes its value from: an existing
 * project secret, or a value pasted here that is saved as a new project
 * secret first (decision 10). A pasted value lives only in this draft until
 * its secret is saved, then the draft points at the secret instead.
 */
export type KeyFieldDraft =
  | { source: "existing"; secretName: string }
  | { source: "new"; secretName: string; value: string };

export type KeyFieldDrafts = Record<string, KeyFieldDraft>;

/** What the connect dialog hands over when saving a key connection. */
export type SaveKeyInput = {
  methodId: string;
  choices: Record<string, string>;
  drafts: KeyFieldDrafts;
  /** Called once a pasted value is saved as secret `name`, so a retry reuses it. */
  onSecretCreated: (field: string, name: string) => void;
};

/** A key connection's fields as the catalog shows them (field → secret name). */
export type KeyConnectionFieldsShown = Record<string, { project: string }>;

/** Drafts for `method`'s fields: the secrets a connection already reads, else a new secret named after the field's env var. */
export const keyFieldDraftsFor = (
  method: ProjectConnectorMethodContract | undefined,
  initialFields?: KeyConnectionFieldsShown | null,
): KeyFieldDrafts =>
  Object.fromEntries(
    (method?.type === "apiKey" ? method.fields : []).map((field) => {
      const existing = initialFields?.[field.name]?.project;
      return [
        field.name,
        existing
          ? { source: "existing", secretName: existing }
          : { source: "new", secretName: newSecretName(field), value: "" },
      ];
    }),
  );

/** The name a pasted value's new secret starts with: the field's env var, else its name in capitals. */
export const newSecretName = (field: { name: string; env: string }) =>
  field.env || field.name.toUpperCase();

/** Whether a new secret's name is already taken, so the field should be picked instead. */
const nameTaken = (draft: KeyFieldDraft, secretNames: string[] | null) =>
  draft.source === "new" &&
  (secretNames ?? []).includes(draft.secretName.trim());

export const keyFieldDraftsComplete = (
  drafts: KeyFieldDrafts,
  secretNames: string[] | null,
): boolean =>
  Object.values(drafts).every((draft) =>
    draft.source === "existing"
      ? (secretNames ?? []).includes(draft.secretName)
      : draft.secretName.trim().length > 0 &&
        draft.value.trim().length > 0 &&
        !nameTaken(draft, secretNames),
  );

/**
 * The project's secret names, for picking a field's secret; null while
 * loading. Loads only while `enabled`. `add` lists a secret the dialog just
 * saved.
 */
export const useProjectSecretNames = (projectId: string, enabled: boolean) => {
  const [names, setNames] = useState<string[] | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void getBrowserScarnApiClient()
      .api.projects({ projectId })
      .secrets.get()
      .then(({ data }) => {
        if (cancelled) return;
        setNames(
          Array.isArray(data) ? data.map((secret) => secret.name).sort() : [],
        );
      })
      .catch(() => {
        if (!cancelled) setNames([]);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, enabled]);
  const add = (name: string) => {
    setNames((current) =>
      current?.includes(name) ? current : [...(current ?? []), name].sort(),
    );
  };
  return { names, add };
};

/** One key field: pick a project secret or paste a value saved as a new one. */
export function KeyFieldInput({
  field,
  draft,
  secretNames,
  disabled,
  onChange,
}: {
  field: ProjectConnectorMethodContract["fields"][number];
  draft: KeyFieldDraft;
  secretNames: string[] | null;
  disabled: boolean;
  onChange: (draft: KeyFieldDraft) => void;
}) {
  const hasSecrets = (secretNames ?? []).length > 0;
  return (
    <Stack spacing={1} role="group" aria-label={field.label}>
      <Stack>
        <Typography variant="subtitle2">{field.label}</Typography>
        {field.env ? (
          <Typography variant="caption" color="text.secondary">
            A machine running <code>{field.env}</code> locally sets it there;
            this connection reads it from a project secret.
          </Typography>
        ) : null}
      </Stack>
      <RadioGroup
        row
        aria-label={`Where ${field.label} comes from`}
        value={draft.source}
        onChange={(event) => {
          onChange(
            event.target.value === "existing"
              ? { source: "existing", secretName: secretNames?.[0] ?? "" }
              : { source: "new", secretName: newSecretName(field), value: "" },
          );
        }}
      >
        <FormControlLabel
          value="existing"
          control={<Radio />}
          label="Use a project secret"
          disabled={disabled || !hasSecrets}
        />
        <FormControlLabel
          value="new"
          control={<Radio />}
          label="Paste a new value"
          disabled={disabled}
        />
      </RadioGroup>
      {draft.source === "existing" ? (
        <TextField
          select
          size="small"
          label={`${field.label} secret`}
          value={
            secretNames?.includes(draft.secretName) ? draft.secretName : ""
          }
          disabled={disabled}
          error={
            secretNames !== null && !secretNames.includes(draft.secretName)
          }
          helperText={
            secretNames !== null && !secretNames.includes(draft.secretName)
              ? draft.secretName
                ? `The project has no secret named ${draft.secretName} any more. Pick another or paste the value again.`
                : "Pick a secret."
              : undefined
          }
          onChange={(event) => {
            onChange({ source: "existing", secretName: event.target.value });
          }}
        >
          {(secretNames ?? []).map((name) => (
            <MenuItem key={name} value={name}>
              {name}
            </MenuItem>
          ))}
        </TextField>
      ) : (
        <>
          <TextField
            size="small"
            label={`${field.label} secret name`}
            value={draft.secretName}
            disabled={disabled}
            autoComplete="off"
            error={nameTaken(draft, secretNames)}
            helperText={
              nameTaken(draft, secretNames)
                ? `A secret named ${draft.secretName.trim()} already exists. Use it, or choose another name.`
                : "Saved as a project secret with this name."
            }
            onChange={(event) => {
              onChange({ ...draft, secretName: event.target.value });
            }}
          />
          <TextField
            size="small"
            type="password"
            label={`${field.label} value`}
            value={draft.value}
            disabled={disabled}
            slotProps={{ htmlInput: { autoComplete: "off" } }}
            onChange={(event) => {
              onChange({ ...draft, value: event.target.value });
            }}
          />
        </>
      )}
    </Stack>
  );
}

/** Each field of an `apiKey` method, each from an existing project secret or a pasted value. */
export function KeyConnectionFields({
  method,
  drafts,
  secretNames,
  disabled,
  onChange,
}: {
  method: ProjectConnectorMethodContract;
  drafts: KeyFieldDrafts;
  secretNames: string[] | null;
  disabled: boolean;
  onChange: (drafts: KeyFieldDrafts) => void;
}) {
  return (
    <Stack spacing={2}>
      {method.fields.map((field) => {
        const draft = drafts[field.name];
        if (!draft) return null;
        return (
          <KeyFieldInput
            key={field.name}
            field={field}
            draft={draft}
            secretNames={secretNames}
            disabled={disabled}
            onChange={(next) => {
              onChange({ ...drafts, [field.name]: next });
            }}
          />
        );
      })}
    </Stack>
  );
}

/** A readable message for a failed key connection save. */
export const keyConnectionErrorMessage = (
  // eslint-disable-next-line local/no-unknown-parameter-type
  error: unknown,
  label: string,
): string => {
  const fallback = `Couldn't save the ${label} connection. Try again.`;
  switch (apiErrorCode(error)) {
    case "MANAGED_CONNECTION_STATE_CONFLICT":
      return `${label} is connected with OAuth. Disconnect it first, then save a key.`;
    case "MANAGED_CONNECTION_SECRET_MISSING":
      return `${parseApiError(error, "A chosen secret no longer exists")}. Pick another secret or paste the value again.`;
    case "MANAGED_CONNECTION_KEY_FIELDS_INVALID":
      return "Every field needs a secret.";
    case "MANAGED_CONNECTION_METHOD_INVALID":
      return `${label} doesn't offer that sign-in method. Reload the page and try again.`;
    case "MANAGED_CONNECTION_OPTION_INVALID":
      return `That choice isn't one ${label} offers. Pick another.`;
    default:
      return parseApiError(error, fallback);
  }
};

type SaveKeyResult =
  | { ok: true; connection: ManagedKeyConnectionContract }
  | { ok: false; message: string };

/**
 * Saves each pasted value as a new project secret (a taken name stops before
 * anything else is sent) and returns every field's secret reference.
 */
export const saveDraftSecrets = async (
  projectId: string,
  input: Pick<SaveKeyInput, "drafts" | "onSecretCreated">,
): Promise<
  | { ok: true; fields: Record<string, { project: string }> }
  | { ok: false; message: string }
> => {
  const project = getBrowserScarnApiClient().api.projects({ projectId });
  const fields: Record<string, { project: string }> = {};
  for (const [field, draft] of Object.entries(input.drafts)) {
    const name = draft.secretName.trim();
    if (draft.source === "new") {
      const { error } = await project.secrets.post({
        name,
        value: draft.value,
      });
      if (error) {
        return {
          ok: false,
          message:
            apiErrorCode(error) === "SECRET_NAME_TAKEN"
              ? `A secret named ${name} already exists. Use it, or choose another name.`
              : parseApiError(error, `Couldn't save the secret ${name}.`),
        };
      }
      input.onSecretCreated(field, name);
    }
    fields[field] = { project: name };
  }
  return { ok: true, fields };
};

/**
 * Saves `connector`'s key connection: first each pasted value as a new
 * project secret (a taken name stops before anything else is sent), then the
 * connection pointing at the secrets by name.
 */
export const saveKeyConnection = async (
  projectId: string,
  connector: ProjectConnectorContract,
  input: SaveKeyInput,
): Promise<SaveKeyResult> => {
  const project = getBrowserScarnApiClient().api.projects({ projectId });
  const saved = await saveDraftSecrets(projectId, input);
  if (!saved.ok) return saved;
  const { fields } = saved;
  const { data, error } = await project
    .connectors({ connectorId: connector.id })
    ["key-connection"].put(
      connector.options.length > 0
        ? { method: input.methodId, optionChoices: input.choices, fields }
        : { method: input.methodId, fields },
    );
  if (error) {
    return {
      ok: false,
      message: keyConnectionErrorMessage(error, connector.label),
    };
  }
  return { ok: true, connection: data };
};
