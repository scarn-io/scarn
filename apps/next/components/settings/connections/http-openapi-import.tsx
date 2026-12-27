"use client";

import { useState } from "react";
import {
  Alert,
  Box,
  Button,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import {
  importOpenApi,
  type OpenApiImportOptions,
  type OpenApiImportResult,
} from "@scarn/sdk/connectors";
import type { HttpOperationsSeam } from "./http-connection-form";
import { fetchOpenApiSpecText } from "./http-connection-client";
import {
  editableOperations,
  listSpecOperations,
  readSpecText,
  isOAuthAuthHint,
  usableAuthHint,
  type SpecOperation,
} from "./http-openapi-import-model";
import {
  OpenApiImportReview,
  type OpenApiApplyMode,
} from "./http-openapi-review";
import {
  OpenApiTagPicker,
  type OpenApiSelection,
} from "./http-openapi-tag-picker";

type LoadedSpec = {
  document: Parameters<typeof importOpenApi>[0];
  operations: SpecOperation[];
  specUrl: string | undefined;
  source: string;
};

const NO_SELECTION: OpenApiSelection = { tags: [], operationIds: [] };

const run = (
  spec: LoadedSpec,
  selection: OpenApiSelection,
  server: string | undefined,
): OpenApiImportResult => {
  const options: OpenApiImportOptions = {
    ...(selection.tags.length > 0 ? { tags: selection.tags } : {}),
    ...(selection.operationIds.length > 0
      ? { operationIds: selection.operationIds }
      : {}),
    ...(server === undefined ? {} : { server }),
    ...(spec.specUrl === undefined ? {} : { specUrl: spec.specUrl }),
  };
  return importOpenApi(spec.document, options);
};

/**
 * "Import from OpenAPI" for the HTTP connection form (ADR 0040, decisions
 * 20 to 24): read a spec from a file or a URL (fetched through Scarn), pick
 * tags or operations when it has many, pick a server, review what was
 * imported and left out, then replace or add to the form's operations.
 * Nothing is saved until the form is.
 */
export function OpenApiImport({
  projectId,
  seam,
}: {
  projectId: string;
  seam: HttpOperationsSeam;
}) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [fetching, setFetching] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [spec, setSpec] = useState<LoadedSpec | null>(null);
  const [selection, setSelection] = useState<OpenApiSelection>(NO_SELECTION);
  const [server, setServer] = useState<string | undefined>(undefined);
  const [customServer, setCustomServer] = useState("");
  const [picking, setPicking] = useState(false);
  const [applied, setApplied] = useState<string | null>(null);
  const disabled = seam.disabled || fetching;

  const result = spec ? run(spec, selection, server) : null;
  const needsPicker =
    result !== null &&
    !result.ok &&
    (result.code === "needs_filter" || result.code === "too_many_operations");
  const showPicker =
    spec !== null &&
    result !== null &&
    result.tags.length > 0 &&
    (needsPicker || picking || (!result.ok && result.code === "no_operations"));
  const servers = result?.servers ?? [];
  const showServers =
    result !== null &&
    ((!result.ok && result.code === "no_server") ||
      (result.ok && servers.length > 1));

  const load = (text: string, source: string, specUrl?: string) => {
    const read = readSpecText(text, source);
    setApplied(null);
    setSelection(NO_SELECTION);
    setServer(undefined);
    setCustomServer("");
    setPicking(false);
    if (!read.ok) {
      setSpec(null);
      setReadError(read.message);
      return;
    }
    setReadError(null);
    setSpec({
      document: read.document,
      operations: listSpecOperations(read.document),
      specUrl,
      source,
    });
  };

  const fetchUrl = async () => {
    const target = url.trim();
    if (target === "" || disabled) return;
    setFetching(true);
    try {
      const fetched = await fetchOpenApiSpecText(projectId, target);
      if (!fetched.ok) {
        setSpec(null);
        setReadError(fetched.message);
        return;
      }
      load(fetched.text, fetched.url, fetched.url);
    } finally {
      setFetching(false);
    }
  };

  const apply = (mode: OpenApiApplyMode, options: { applyAuth: boolean }) => {
    if (!result?.ok) return;
    const operations = editableOperations(result.operations);
    if (mode === "replace") seam.replace(operations);
    else seam.append(operations);
    if (seam.baseUrl.trim() === "") seam.setBaseUrl(result.baseUrl);
    const hint = usableAuthHint(result.authHints);
    if (options.applyAuth && hint) {
      if (isOAuthAuthHint(hint)) {
        seam.setOAuth({
          authorizationUrl: hint.oauth2.authorizationUrl,
          tokenUrl: hint.oauth2.tokenUrl,
          scopes: hint.oauth2.scopes,
        });
      } else {
        seam.setKeyTemplates({
          headers: hint.headers ?? {},
          query: hint.query ?? {},
        });
      }
    }
    setApplied(
      `${mode === "replace" ? "Replaced the operations with" : "Added"} ${String(operations.length)} imported operation${operations.length === 1 ? "" : "s"}. Review them, then save the connection.`,
    );
    setSpec(null);
    setOpen(false);
  };

  if (!open) {
    return (
      <Stack spacing={1}>
        {applied ? (
          <Alert
            severity="success"
            onClose={() => {
              setApplied(null);
            }}
          >
            {applied}
          </Alert>
        ) : null}
        <Box>
          <Button
            variant="outlined"
            size="small"
            disabled={seam.disabled}
            onClick={() => {
              setOpen(true);
            }}
          >
            Import from OpenAPI
          </Button>
        </Box>
      </Stack>
    );
  }

  return (
    <Stack
      spacing={1.5}
      role="region"
      aria-label="Import from OpenAPI"
      sx={{ border: 1, borderColor: "divider", borderRadius: 1, p: 2 }}
    >
      <Typography variant="subtitle1">Import from OpenAPI</Typography>
      <Typography variant="body2" color="text.secondary">
        An OpenAPI 3.0 or 3.1 spec, JSON or YAML. Nothing is saved until you
        save the connection.
      </Typography>
      <Stack direction="row" spacing={1} alignItems="flex-start">
        <Button
          variant="outlined"
          size="small"
          component="label"
          disabled={disabled}
        >
          Upload a spec
          <input
            hidden
            type="file"
            aria-label="Spec file"
            accept=".json,.yaml,.yml,application/json,application/yaml,text/yaml"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              void file.text().then((text) => {
                load(text, file.name);
              });
            }}
          />
        </Button>
        <TextField
          size="small"
          label="Spec URL"
          placeholder="https://api.example.com/openapi.json"
          value={url}
          disabled={disabled}
          sx={{ flex: 1 }}
          onChange={(event) => {
            setUrl(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void fetchUrl();
            }
          }}
        />
        <Button
          size="small"
          variant="outlined"
          loading={fetching}
          disabled={disabled || url.trim() === ""}
          onClick={() => void fetchUrl()}
        >
          Fetch
        </Button>
      </Stack>
      {readError ? <Alert severity="error">{readError}</Alert> : null}
      {result && !result.ok && !needsPicker ? (
        <Alert severity={result.code === "no_server" ? "info" : "error"}>
          {result.message}
        </Alert>
      ) : null}
      {needsPicker ? <Alert severity="info">{result.message}</Alert> : null}
      {showServers ? (
        <Stack direction="row" spacing={1} alignItems="flex-start">
          {servers.length > 0 ? (
            <TextField
              select
              size="small"
              label="Server"
              value={
                server !== undefined && servers.includes(server) ? server : ""
              }
              disabled={disabled}
              sx={{ minWidth: 240 }}
              onChange={(event) => {
                setServer(event.target.value);
              }}
            >
              {servers.map((item) => (
                <MenuItem key={item} value={item}>
                  {item}
                </MenuItem>
              ))}
            </TextField>
          ) : null}
          <TextField
            size="small"
            label="Or the API's base URL"
            placeholder="https://api.example.com/v1"
            value={customServer}
            disabled={disabled}
            sx={{ flex: 1 }}
            onChange={(event) => {
              setCustomServer(event.target.value);
            }}
          />
          <Button
            size="small"
            disabled={disabled || customServer.trim() === ""}
            onClick={() => {
              setServer(customServer.trim());
            }}
          >
            Use
          </Button>
        </Stack>
      ) : null}
      {showPicker ? (
        <OpenApiTagPicker
          key={spec.source}
          tags={result.tags}
          operations={spec.operations}
          initial={selection}
          disabled={disabled}
          onImport={(next) => {
            setSelection(next);
            setPicking(false);
          }}
        />
      ) : null}
      {result?.ok ? (
        <>
          {!picking && result.tags.length > 1 ? (
            <Box>
              <Button
                size="small"
                color="inherit"
                onClick={() => {
                  setPicking(true);
                }}
              >
                Choose by tag
              </Button>
            </Box>
          ) : null}
          <OpenApiImportReview
            key={`${String(result.operations.length)}:${result.baseUrl}`}
            result={result}
            hasOperations={seam.operations.length > 0}
            baseUrlEmpty={seam.baseUrl.trim() === ""}
            disabled={disabled}
            onApply={apply}
          />
        </>
      ) : null}
      <Box>
        <Button
          size="small"
          color="inherit"
          disabled={fetching}
          onClick={() => {
            setOpen(false);
            setSpec(null);
            setReadError(null);
          }}
        >
          Cancel import
        </Button>
      </Box>
    </Stack>
  );
}
