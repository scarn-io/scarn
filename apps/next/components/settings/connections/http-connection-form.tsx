"use client";

import { useState, type ReactNode } from "react";
import {
  Alert,
  Button,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type {
  HttpConnectionContract,
  ManagedConnectionContract,
} from "@scarn/api/frontend-contracts";
import {
  httpBaseUrlProblems,
  httpOperationReadOnly,
} from "@scarn/sdk/connectors";
import {
  KeyFieldInput,
  keyFieldDraftsComplete,
  newSecretName,
  saveDraftSecrets,
  useProjectSecretNames,
  type KeyFieldDraft,
  type KeyFieldDrafts,
} from "../project-mcp-key-connection";
import { saveHttpConnection } from "./http-connection-client";
import {
  DEFAULT_HEADER_ROWS,
  TemplateRows,
  rowsFrom,
  rowsToRecord,
  templateFieldNames,
  templateRowsValid,
  type TemplateRow,
} from "./http-key-templates";
import type { EditableHttpOperation } from "./http-operation-draft";
import { HttpAccessSwitches, HttpSaveOutcome } from "./http-connection-notices";
import { HttpOperationsEditor } from "./http-operations-editor";

const CONNECTION_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const FIELD_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/u;

/**
 * Lets a caller (e.g. an OpenAPI import) put operations into the form, fill
 * the base URL, and replace the key's header and query templates.
 */
export type HttpOperationsSeam = {
  operations: readonly EditableHttpOperation[];
  replace: (operations: EditableHttpOperation[]) => void;
  append: (operations: EditableHttpOperation[]) => void;
  baseUrl: string;
  setBaseUrl: (baseUrl: string) => void;
  setKeyTemplates: (templates: {
    headers: Readonly<Record<string, string>>;
    query: Readonly<Record<string, string>>;
  }) => void;
  disabled: boolean;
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

/** The operations a connection serves now, so only those can be tried. */
const servedNames = (
  connection: ManagedConnectionContract | undefined,
): Set<string> => {
  const http = connection?.http;
  if (!http) return new Set();
  return new Set(
    http.operations
      .filter((operation) => !http.readOnly || httpOperationReadOnly(operation))
      .map((operation) => operation.name),
  );
};

/**
 * Adds a custom HTTP connection (ADR 0040), or changes `connection` (its
 * name is then fixed): base URL, operations, the key's header and query
 * templates with a project secret per `{field}`, and the read-only switch.
 * `initialOperations` and `renderOperationsActions` are the seam for
 * importing operations from elsewhere.
 */
export function HttpConnectionForm({
  projectId,
  connection,
  initialOperations,
  renderOperationsActions,
  onClose,
  onSaved,
  onDone,
}: {
  projectId: string;
  connection?: ManagedConnectionContract;
  initialOperations?: readonly EditableHttpOperation[];
  renderOperationsActions?: (seam: HttpOperationsSeam) => ReactNode;
  onClose: () => void;
  onSaved: (connection: HttpConnectionContract) => void;
  onDone: () => void;
}) {
  const http = connection?.http ?? null;
  const [name, setName] = useState(connection?.name ?? "");
  const [label, setLabel] = useState(connection?.label ?? "");
  const [baseUrl, setBaseUrl] = useState(http?.baseUrl ?? "");
  const [operations, setOperations] = useState<EditableHttpOperation[]>(() => [
    ...(initialOperations ?? http?.operations ?? []),
  ]);
  const [readOnly, setReadOnly] = useState(http?.readOnly ?? true);
  const [requestTool, setRequestTool] = useState(http?.requestTool ?? false);
  const [headers, setHeaders] = useState<TemplateRow[]>(() =>
    connection ? rowsFrom(connection.key?.headers) : DEFAULT_HEADER_ROWS,
  );
  const [query, setQuery] = useState<TemplateRow[]>(() =>
    rowsFrom(connection?.key?.query),
  );
  const [drafts, setDrafts] = useState<KeyFieldDrafts>({});
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [saved, setSaved] = useState<HttpConnectionContract | null>(null);
  const secretNames = useProjectSecretNames(projectId, true);

  const current = saved ?? connection;
  const fieldNames = templateFieldNames([...headers, ...query]);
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
  const baseUrlValid = httpBaseUrlProblems(baseUrl.trim()).length === 0;
  const canSave =
    nameValid &&
    baseUrlValid &&
    operations.length > 0 &&
    headers.length + query.length > 0 &&
    templateRowsValid(headers, "header") &&
    templateRowsValid(query, "query") &&
    fieldNames.length > 0 &&
    badFields.length === 0 &&
    secretNames.names !== null &&
    keyFieldDraftsComplete(shownDrafts, secretNames.names);

  const seam: HttpOperationsSeam = {
    operations,
    replace: setOperations,
    append: (more) => {
      setOperations((items) => [...items, ...more]);
    },
    baseUrl,
    setBaseUrl,
    setKeyTemplates: (templates) => {
      setHeaders(rowsFrom(templates.headers));
      setQuery(rowsFrom(templates.query));
    },
    disabled: isSaving,
  };

  const save = async () => {
    if (!canSave || isSaving) return;
    setError(null);
    setProblems([]);
    setIsSaving(true);
    try {
      const secrets = await saveDraftSecrets(projectId, {
        drafts: shownDrafts,
        onSecretCreated: (field, secretName) => {
          setDrafts((items) => ({
            ...items,
            [field]: { source: "existing", secretName },
          }));
          secretNames.add(secretName);
        },
      });
      if (!secrets.ok) {
        setError(secrets.message);
        return;
      }
      const result = await saveHttpConnection(projectId, name, {
        ...(label.trim() ? { label: label.trim() } : {}),
        baseUrl: baseUrl.trim(),
        operations,
        requestTool,
        readOnly,
        headers: rowsToRecord(headers),
        query: rowsToRecord(query),
        fields: secrets.fields,
      });
      if (!result.ok) {
        setError(result.message);
        setProblems(result.problems);
        return;
      }
      setSaved(result.connection);
      onSaved(result.connection);
    } catch {
      setError(`Couldn't save the ${name} connection. Try again.`);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <DialogTitle id="connection-dialog-title">
        {connection
          ? `Change the ${connection.label} connection`
          : "Connect an HTTP API"}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <HttpSaveOutcome
            error={error}
            problems={problems}
            saved={saved}
            keyRejectedAt={current?.keyRejectedAt}
          />
          <DialogContentText>
            For an HTTP API without an MCP server. Each operation becomes a
            tool; Scarn sends the requests and adds the key.
          </DialogContentText>
          <TextField
            size="small"
            label="Name"
            value={name}
            disabled={isSaving || connection !== undefined || saved !== null}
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
            label="Label"
            value={label}
            disabled={isSaving}
            helperText="Shown in Scarn; defaults to the name."
            onChange={(event) => {
              setLabel(event.target.value);
            }}
          />
          <TextField
            size="small"
            label="Base URL"
            placeholder="https://api.example.com/v1"
            value={baseUrl}
            disabled={isSaving}
            error={baseUrl !== "" && !baseUrlValid}
            helperText="Public HTTPS URL without a query, fragment or credentials."
            onChange={(event) => {
              setBaseUrl(event.target.value);
            }}
          />
          {renderOperationsActions?.(seam)}
          <HttpOperationsEditor
            projectId={projectId}
            operations={operations}
            onChange={setOperations}
            problemsOptions={{
              reservedHeaders: headers.map((row) => row.name.trim()),
              reservedQuery: query.map((row) => row.name.trim()),
            }}
            tryConnectionName={current?.http ? current.name : null}
            tryable={servedNames(current)}
            disabled={isSaving}
          />
          <HttpAccessSwitches
            operations={operations}
            readOnly={readOnly}
            requestTool={requestTool}
            disabled={isSaving}
            onReadOnlyChange={setReadOnly}
            onRequestToolChange={setRequestTool}
          />
          <TemplateRows
            kind="header"
            rows={headers}
            disabled={isSaving}
            onChange={setHeaders}
          />
          <TemplateRows
            kind="query"
            rows={query}
            disabled={isSaving}
            onChange={setQuery}
          />
          {query.length > 0 ? (
            <Alert severity="warning">
              A key in the URL may end up in the provider&apos;s access logs.
              Use a header if the API accepts one.
            </Alert>
          ) : null}
          {badFields.length > 0 ? (
            <Typography variant="caption" color="error">
              Field names start with a letter and use letters, digits and
              underscores: {badFields.join(", ")}
            </Typography>
          ) : fieldNames.length === 0 ? (
            <Typography variant="caption" color="text.secondary">
              Name at least one field in a template, like{" "}
              <code>{"{token}"}</code>.
            </Typography>
          ) : null}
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
                    setDrafts((items) => ({ ...items, [field]: next }));
                  }}
                />
              );
            })}
          <Alert severity="warning">
            The secrets are sent to this API on every call. Anyone who can run
            steps in this project will be able to act there with them.
          </Alert>
          <Alert severity="info">
            API responses are data, but they can contain text meant to steer the
            agent. Keep the connection read-only unless steps need to write, and
            review what your steps do with what they read.
          </Alert>
        </Stack>
      </DialogContent>
      <DialogActions>
        {saved ? (
          <Button onClick={onDone} disabled={isSaving}>
            Done
          </Button>
        ) : (
          <Button onClick={onClose} disabled={isSaving}>
            Cancel
          </Button>
        )}
        <Button
          variant="contained"
          loading={isSaving}
          disabled={!canSave}
          onClick={() => void save()}
        >
          Save connection
        </Button>
      </DialogActions>
    </>
  );
}
