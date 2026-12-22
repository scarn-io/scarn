"use client";

import { useState } from "react";
import {
  Alert,
  Button,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  IconButton,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import type {
  CustomKeyConnectionContract,
  ManagedConnectionContract,
} from "@scarn/api/frontend-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { apiErrorCode, parseApiError } from "@/app/_lib/api-error";
import {
  KeyFieldInput,
  keyFieldDraftsComplete,
  newSecretName,
  saveDraftSecrets,
  useProjectSecretNames,
  type KeyFieldDraft,
  type KeyFieldDrafts,
} from "./project-mcp-key-connection";

/**
 * Custom key connections (decision 8): an MCP URL outside the catalog, typed
 * in full, header templates like `Authorization: Bearer {token}`, and a
 * project secret for each `{field}` the templates name. A pasted value is
 * saved as a project secret first; only secret names reach the connection.
 */

type HeaderRow = { name: string; template: string };

const CONNECTION_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const FIELD_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/u;
const PLACEHOLDER_PATTERN = /\{([^{}]*)\}/gu;

/** The `{field}` names the header templates use, in first-seen order (as the server reads them). */
export const customKeyFieldNames = (rows: HeaderRow[]): string[] => [
  ...new Set(
    rows.flatMap((row) =>
      [...row.template.matchAll(PLACEHOLDER_PATTERN)].map(
        (match) => match[1] ?? "",
      ),
    ),
  ),
];

const customKeyErrorMessage = (
  // eslint-disable-next-line local/no-unknown-parameter-type
  error: unknown,
  name: string,
): string => {
  switch (apiErrorCode(error)) {
    case "MANAGED_CONNECTION_RESOURCE_INVALID":
      return "The URL must be an https URL without a query, fragment or credentials.";
    case "MANAGED_CONNECTION_KEY_HEADERS_INVALID":
      return "Every {placeholder} in a header must name a field, and each header can appear once.";
    case "MANAGED_CONNECTION_SECRET_MISSING":
      return `${parseApiError(error, "A chosen secret no longer exists")}. Pick another secret or paste the value again.`;
    case "MANAGED_CONNECTION_EXISTS":
      return parseApiError(error, `A connection named ${name} already exists.`);
    case "MANAGED_CONNECTION_STATE_CONFLICT":
      return `${name} is connected with OAuth. Disconnect it first, then save a key.`;
    default:
      return parseApiError(error, `Couldn't save the ${name} connection.`);
  }
};

type CustomKeyResult =
  | { ok: true; connection: CustomKeyConnectionContract }
  | { ok: false; message: string };

const saveCustomKeyConnection = async (
  projectId: string,
  input: {
    name: string;
    url: string;
    headers: Record<string, string>;
    drafts: KeyFieldDrafts;
    onSecretCreated: (field: string, name: string) => void;
  },
): Promise<CustomKeyResult> => {
  const saved = await saveDraftSecrets(projectId, input);
  if (!saved.ok) return saved;
  const { data, error } = await getBrowserScarnApiClient()
    .api.projects({ projectId })
    ["custom-key-connections"]({ name: input.name })
    .put({ url: input.url, headers: input.headers, fields: saved.fields });
  if (error) {
    return { ok: false, message: customKeyErrorMessage(error, input.name) };
  }
  return { ok: true, connection: data };
};

const initialRows = (
  connection: ManagedConnectionContract | undefined,
): HeaderRow[] => {
  const headers = connection?.key?.headers;
  return headers
    ? Object.entries(headers).map(([name, template]) => ({ name, template }))
    : [{ name: "Authorization", template: "Bearer {token}" }];
};

const draftFor = (
  field: string,
  connection: ManagedConnectionContract | undefined,
): KeyFieldDraft => {
  const existing = connection?.key?.fields[field]?.project;
  return existing
    ? { source: "existing", secretName: existing }
    : {
        source: "new",
        secretName: newSecretName({ name: field, env: "" }),
        value: "",
      };
};

/**
 * Adds a custom key connection, or changes `connection` (its name is then
 * fixed). `onSaved` gets the connection as the API returned it.
 */
export function CustomKeyConnectionBody({
  projectId,
  connection,
  onClose,
  onSaved,
  onSavingChange,
}: {
  projectId: string;
  connection?: ManagedConnectionContract;
  onClose: () => void;
  onSaved: (connection: CustomKeyConnectionContract) => void;
  onSavingChange?: (saving: boolean) => void;
}) {
  const [name, setName] = useState(connection?.name ?? "");
  const [url, setUrl] = useState(connection?.resource ?? "");
  const [rows, setRows] = useState<HeaderRow[]>(() => initialRows(connection));
  const [drafts, setDrafts] = useState<KeyFieldDrafts>({});
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const secretNames = useProjectSecretNames(projectId, true);

  const fieldNames = customKeyFieldNames(rows);
  const badFields = fieldNames.filter(
    (field) => !FIELD_NAME_PATTERN.test(field),
  );
  const shownDrafts: KeyFieldDrafts = Object.fromEntries(
    fieldNames.map((field) => [
      field,
      drafts[field] ?? draftFor(field, connection),
    ]),
  );
  const nameValid = CONNECTION_NAME_PATTERN.test(name);
  const urlValid = (() => {
    try {
      const parsed = new URL(url.trim());
      return (
        parsed.protocol === "https:" &&
        !parsed.username &&
        !parsed.password &&
        !parsed.search &&
        !parsed.hash
      );
    } catch {
      return false;
    }
  })();
  const rowsValid =
    rows.every(
      (row) =>
        /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u.test(row.name.trim()) &&
        row.template.trim() !== "" &&
        !/[\r\n]/u.test(row.template) &&
        !/[{}]/u.test(row.template.replace(PLACEHOLDER_PATTERN, "")),
    ) &&
    new Set(rows.map((row) => row.name.trim().toLowerCase())).size ===
      rows.length;
  const canSave =
    nameValid &&
    urlValid &&
    rows.length > 0 &&
    rowsValid &&
    fieldNames.length > 0 &&
    badFields.length === 0 &&
    secretNames.names !== null &&
    keyFieldDraftsComplete(shownDrafts, secretNames.names);

  const updateRow = (index: number, next: Partial<HeaderRow>) => {
    setRows((current) =>
      current.map((row, at) => (at === index ? { ...row, ...next } : row)),
    );
  };

  const save = () => {
    if (!canSave || isSaving) return;
    setError(null);
    setIsSaving(true);
    onSavingChange?.(true);
    void saveCustomKeyConnection(projectId, {
      name,
      url: url.trim(),
      headers: Object.fromEntries(
        rows.map((row) => [row.name.trim(), row.template]),
      ),
      drafts: shownDrafts,
      onSecretCreated: (field, secretName) => {
        setDrafts((current) => ({
          ...current,
          [field]: { source: "existing", secretName },
        }));
        secretNames.add(secretName);
      },
    })
      .then((result) => {
        if (!result.ok) {
          setError(result.message);
          return;
        }
        onSaved(result.connection);
      })
      .catch(() => {
        setError(`Couldn't save the ${name} connection. Try again.`);
      })
      .finally(() => {
        setIsSaving(false);
        onSavingChange?.(false);
      });
  };

  return (
    <>
      <DialogTitle id="connection-dialog-title">
        {connection
          ? `Change the ${connection.label} connection`
          : "Add a custom key connection"}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {error ? <Alert severity="error">{error}</Alert> : null}
          <DialogContentText>
            For an MCP server that isn&apos;t in the catalog and signs in with a
            key. Each <code>{"{field}"}</code> in a header is filled from a
            project secret on every call.
          </DialogContentText>
          <TextField
            size="small"
            label="Name"
            value={name}
            disabled={isSaving || connection !== undefined}
            error={name !== "" && !nameValid}
            helperText={
              name !== "" && !nameValid
                ? "Lowercase letters, digits and hyphens."
                : "What steps use in auth: { connection }."
            }
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
          <TextField
            size="small"
            label="MCP URL"
            placeholder="https://mcp.example.com/mcp"
            value={url}
            disabled={isSaving}
            error={url !== "" && !urlValid}
            helperText="HTTPS URL without a query, fragment or credentials."
            onChange={(event) => {
              setUrl(event.target.value);
            }}
          />
          <Stack spacing={1} role="group" aria-label="Headers">
            <Typography variant="subtitle2">Headers</Typography>
            {rows.map((row, index) => (
              <Stack
                key={index}
                direction="row"
                spacing={1}
                alignItems="center"
              >
                <TextField
                  size="small"
                  label="Header"
                  value={row.name}
                  disabled={isSaving}
                  sx={{ flex: 1 }}
                  onChange={(event) => {
                    updateRow(index, { name: event.target.value });
                  }}
                />
                <TextField
                  size="small"
                  label="Value template"
                  value={row.template}
                  disabled={isSaving}
                  sx={{ flex: 2 }}
                  onChange={(event) => {
                    updateRow(index, { template: event.target.value });
                  }}
                />
                <IconButton
                  aria-label={`Remove header ${row.name}`}
                  disabled={isSaving || rows.length === 1}
                  onClick={() => {
                    setRows((current) =>
                      current.filter((_, at) => at !== index),
                    );
                  }}
                >
                  <CloseIcon fontSize="small" />
                </IconButton>
              </Stack>
            ))}
            <Button
              size="small"
              sx={{ alignSelf: "flex-start" }}
              disabled={isSaving}
              onClick={() => {
                setRows((current) => [...current, { name: "", template: "" }]);
              }}
            >
              Add header
            </Button>
            {badFields.length > 0 ? (
              <Typography variant="caption" color="error">
                Field names start with a letter and use letters, digits and
                underscores: {badFields.join(", ")}
              </Typography>
            ) : fieldNames.length === 0 ? (
              <Typography variant="caption" color="text.secondary">
                Name at least one field, like <code>{"{token}"}</code>.
              </Typography>
            ) : null}
          </Stack>
          {fieldNames
            .filter((field) => FIELD_NAME_PATTERN.test(field))
            .map((field) => {
              const draft = shownDrafts[field];
              if (!draft) return null;
              return (
                <KeyFieldInput
                  key={field}
                  field={{ name: field, label: field, env: "" }}
                  draft={draft}
                  secretNames={secretNames.names}
                  disabled={isSaving}
                  onChange={(next) => {
                    setDrafts((current) => ({ ...current, [field]: next }));
                  }}
                />
              );
            })}
          <Alert severity="warning">
            The secrets are sent to this URL on every call. Anyone who can run
            steps in this project will be able to act there with them.
          </Alert>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={isSaving}>
          Cancel
        </Button>
        <Button
          variant="contained"
          loading={isSaving}
          disabled={!canSave}
          onClick={save}
        >
          Save connection
        </Button>
      </DialogActions>
    </>
  );
}
