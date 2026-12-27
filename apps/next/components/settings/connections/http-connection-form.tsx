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
} from "@mui/material";
import type {
  HttpConnectionContract,
  ManagedConnectionContract,
} from "@scarn/api/frontend-contracts";
import { httpBaseUrlProblems } from "@scarn/sdk/connectors";
import {
  keyFieldDraftsComplete,
  saveDraftSecrets,
  useProjectSecretNames,
  type KeyFieldDrafts,
} from "../project-mcp-key-connection";
import { saveHttpConnection } from "./http-connection-client";
import {
  DEFAULT_HEADER_ROWS,
  FIELD_NAME_PATTERN,
  HttpKeyFields,
  keyDraftFor,
  rowsFrom,
  rowsToRecord,
  templateFieldNames,
  templateRowsValid,
  type TemplateRow,
} from "./http-key-templates";
import type { EditableHttpOperation } from "./http-operation-draft";
import {
  HttpAccessSwitches,
  HttpSaveOutcome,
  servedOperationNames,
} from "./http-connection-notices";
import {
  CLIENT_SECRET_FIELD,
  HttpAuthChoice,
  HttpOAuthSettings,
  oauthBody,
  oauthDraftComplete,
  oauthDraftFrom,
  type HttpAuthKind,
  type OAuthDraft,
} from "./http-oauth-settings";
import { HttpOAuthSignIn, isOAuthHttpConnection } from "./http-oauth-sign-in";
import { HttpOperationsEditor } from "./http-operations-editor";

const CONNECTION_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

/**
 * Lets a caller (e.g. an OpenAPI import) put operations into the form, fill
 * the base URL, and replace the key's header and query templates or switch
 * to OAuth 2 with the spec's URLs and scopes.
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
  setOAuth: (oauth: {
    authorizationUrl: string;
    tokenUrl: string;
    scopes: readonly string[];
  }) => void;
  disabled: boolean;
};

/**
 * Adds a custom HTTP connection (ADR 0040), or changes `connection` (its
 * name is then fixed): base URL, operations, how it signs in (a key's header
 * and query templates with a project secret per `{field}`, or OAuth 2
 * settings, then a sign-in once saved), and the read-only switch.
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
  const [auth, setAuth] = useState<HttpAuthKind>(http?.oauth ? "oauth" : "key");
  const [oauth, setOAuth] = useState<OAuthDraft>(() =>
    oauthDraftFrom(http?.oauth),
  );
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [saved, setSaved] = useState<HttpConnectionContract | null>(null);
  const secretNames = useProjectSecretNames(projectId, true);

  const current = saved ?? connection;
  const fieldNames = templateFieldNames([...headers, ...query]);
  const shownDrafts: KeyFieldDrafts = Object.fromEntries(
    fieldNames.map((field) => [
      field,
      drafts[field] ?? keyDraftFor(field, connection),
    ]),
  );
  const nameValid = CONNECTION_NAME_PATTERN.test(name);
  const baseUrlValid = httpBaseUrlProblems(baseUrl.trim()).length === 0;
  const keyValid =
    headers.length + query.length > 0 &&
    templateRowsValid(headers, "header") &&
    templateRowsValid(query, "query") &&
    fieldNames.length > 0 &&
    fieldNames.every((field) => FIELD_NAME_PATTERN.test(field)) &&
    secretNames.names !== null &&
    keyFieldDraftsComplete(shownDrafts, secretNames.names);
  const canSave =
    nameValid &&
    baseUrlValid &&
    operations.length > 0 &&
    (auth === "oauth"
      ? oauthDraftComplete(oauth, secretNames.names)
      : keyValid);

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
      setAuth("key");
    },
    setOAuth: (settings) => {
      setOAuth((draft) => ({
        ...draft,
        authorizationUrl: settings.authorizationUrl,
        tokenUrl: settings.tokenUrl,
        scopes: settings.scopes.join(" "),
      }));
      setAuth("oauth");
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
        drafts:
          auth === "oauth"
            ? { [CLIENT_SECRET_FIELD]: oauth.clientSecret }
            : shownDrafts,
        onSecretCreated: (field, secretName) => {
          const draft = { source: "existing", secretName } as const;
          if (auth === "oauth") {
            setOAuth((items) => ({ ...items, clientSecret: draft }));
          } else {
            setDrafts((items) => ({ ...items, [field]: draft }));
          }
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
        ...(auth === "oauth"
          ? {
              headers: {},
              query: {},
              fields: {},
              oauth: oauthBody(
                oauth,
                secrets.fields[CLIENT_SECRET_FIELD]?.project ?? "",
              ),
            }
          : {
              headers: rowsToRecord(headers),
              query: rowsToRecord(query),
              fields: secrets.fields,
            }),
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
          {saved && isOAuthHttpConnection(saved) ? (
            <HttpOAuthSignIn projectId={projectId} connection={saved} />
          ) : null}
          <DialogContentText>
            For an HTTP API without an MCP server. Each operation becomes a
            tool; Scarn sends the requests and signs them in.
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
            problemsOptions={
              auth === "oauth"
                ? { reservedHeaders: ["Authorization"], reservedQuery: [] }
                : {
                    reservedHeaders: headers.map((row) => row.name.trim()),
                    reservedQuery: query.map((row) => row.name.trim()),
                  }
            }
            tryConnectionName={current?.http ? current.name : null}
            tryable={servedOperationNames(current)}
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
          <HttpAuthChoice value={auth} disabled={isSaving} onChange={setAuth} />
          {auth === "oauth" ? (
            <HttpOAuthSettings
              draft={oauth}
              secretNames={secretNames.names}
              disabled={isSaving}
              onChange={setOAuth}
            />
          ) : (
            <HttpKeyFields
              headers={headers}
              query={query}
              drafts={shownDrafts}
              secretNames={secretNames.names}
              disabled={isSaving}
              onHeadersChange={setHeaders}
              onQueryChange={setQuery}
              onDraftChange={(field, next) => {
                setDrafts((items) => ({ ...items, [field]: next }));
              }}
            />
          )}
          <Alert severity="warning">
            {auth === "oauth"
              ? "Scarn sends the signed-in account's token to this API on every call. Anyone who can run steps in this project will be able to act there as that account."
              : "The secrets are sent to this API on every call. Anyone who can run steps in this project will be able to act there with them."}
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
