"use client";

import {
  Alert,
  Button,
  IconButton,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import type { ManagedConnectionContract } from "@scarn/api/frontend-contracts";
import {
  KeyFieldInput,
  newSecretName,
  type KeyFieldDraft,
  type KeyFieldDrafts,
} from "../project-mcp-key-connection";

/**
 * Header and query-string templates for an HTTP connection's key, like
 * `Authorization: Bearer {token}` or `api_key={key}`. Each `{field}` is
 * filled from a project secret on every call.
 */
export type TemplateRow = { name: string; template: string };

const PLACEHOLDER_PATTERN = /\{([^{}]*)\}/gu;
const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u;
const QUERY_KEY_PATTERN = /^[A-Za-z0-9_.\-[\]]+$/u;
export const FIELD_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/u;

export const DEFAULT_HEADER_ROWS: TemplateRow[] = [
  { name: "Authorization", template: "Bearer {token}" },
];

export const rowsFrom = (
  templates: Record<string, string> | null | undefined,
): TemplateRow[] =>
  Object.entries(templates ?? {}).map(([name, template]) => ({
    name,
    template,
  }));

/** The `{field}` names the templates use, each once, in order. */
export const templateFieldNames = (rows: TemplateRow[]): string[] => [
  ...new Set(
    rows.flatMap((row) =>
      [...row.template.matchAll(PLACEHOLDER_PATTERN)].map(
        (match) => match[1] ?? "",
      ),
    ),
  ),
];

export const rowsToRecord = (rows: TemplateRow[]): Record<string, string> =>
  Object.fromEntries(rows.map((row) => [row.name.trim(), row.template]));

export const templateRowsValid = (
  rows: TemplateRow[],
  kind: "header" | "query",
): boolean =>
  rows.every(
    (row) =>
      (kind === "header" ? HEADER_NAME_PATTERN : QUERY_KEY_PATTERN).test(
        row.name.trim(),
      ) &&
      row.template.trim() !== "" &&
      !/[\r\n]/u.test(row.template) &&
      !/[{}]/u.test(row.template.replace(PLACEHOLDER_PATTERN, "")),
  ) &&
  new Set(
    rows.map((row) =>
      kind === "header" ? row.name.trim().toLowerCase() : row.name.trim(),
    ),
  ).size === rows.length;

const ROW_LABELS = {
  header: {
    title: "Headers",
    nameLabel: "Header",
    valueLabel: "Value template",
    addLabel: "Add header",
  },
  query: {
    title: "Query-string keys",
    nameLabel: "Query key",
    valueLabel: "Query value template",
    addLabel: "Add query key",
  },
  param: {
    title: "Extra authorize parameters",
    nameLabel: "Parameter",
    valueLabel: "Parameter value",
    addLabel: "Add parameter",
  },
};

/** Name and value rows: a key's header or query templates, or OAuth authorize parameters. */
export function TemplateRows({
  kind,
  rows,
  disabled,
  onChange,
}: {
  kind: "header" | "query" | "param";
  rows: TemplateRow[];
  disabled: boolean;
  onChange: (rows: TemplateRow[]) => void;
}) {
  const { title, nameLabel, valueLabel, addLabel } = ROW_LABELS[kind];
  const update = (index: number, next: Partial<TemplateRow>) => {
    onChange(rows.map((row, at) => (at === index ? { ...row, ...next } : row)));
  };
  return (
    <Stack spacing={1} role="group" aria-label={title}>
      <Typography variant="subtitle2">{title}</Typography>
      {rows.map((row, index) => (
        <Stack key={index} direction="row" spacing={1} alignItems="center">
          <TextField
            size="small"
            label={nameLabel}
            value={row.name}
            disabled={disabled}
            sx={{ flex: 1 }}
            onChange={(event) => {
              update(index, { name: event.target.value });
            }}
          />
          <TextField
            size="small"
            label={valueLabel}
            value={row.template}
            disabled={disabled}
            sx={{ flex: 2 }}
            onChange={(event) => {
              update(index, { template: event.target.value });
            }}
          />
          <IconButton
            aria-label={`Remove ${nameLabel.toLowerCase()} ${row.name}`}
            disabled={disabled}
            onClick={() => {
              onChange(rows.filter((_, at) => at !== index));
            }}
          >
            <CloseIcon fontSize="small" />
          </IconButton>
        </Stack>
      ))}
      <Button
        size="small"
        sx={{ alignSelf: "flex-start" }}
        disabled={disabled}
        onClick={() => {
          onChange([...rows, { name: "", template: "" }]);
        }}
      >
        {addLabel}
      </Button>
    </Stack>
  );
}

/**
 * A key's header and query templates, then one project secret per
 * `{field}` they name: picked from the project's secrets or pasted.
 */
export function HttpKeyFields({
  headers,
  query,
  drafts,
  secretNames,
  disabled,
  onHeadersChange,
  onQueryChange,
  onDraftChange,
}: {
  headers: TemplateRow[];
  query: TemplateRow[];
  drafts: KeyFieldDrafts;
  secretNames: string[] | null;
  disabled: boolean;
  onHeadersChange: (rows: TemplateRow[]) => void;
  onQueryChange: (rows: TemplateRow[]) => void;
  onDraftChange: (field: string, draft: KeyFieldDraft) => void;
}) {
  const fieldNames = templateFieldNames([...headers, ...query]);
  const badFields = fieldNames.filter(
    (field) => !FIELD_NAME_PATTERN.test(field),
  );
  return (
    <>
      <TemplateRows
        kind="header"
        rows={headers}
        disabled={disabled}
        onChange={onHeadersChange}
      />
      <TemplateRows
        kind="query"
        rows={query}
        disabled={disabled}
        onChange={onQueryChange}
      />
      {query.length > 0 ? (
        <Alert severity="warning">
          A key in the URL may end up in the provider&apos;s access logs. Use a
          header if the API accepts one.
        </Alert>
      ) : null}
      {badFields.length > 0 ? (
        <Typography variant="caption" color="error">
          Field names start with a letter and use letters, digits and
          underscores: {badFields.join(", ")}
        </Typography>
      ) : fieldNames.length === 0 ? (
        <Typography variant="caption" color="text.secondary">
          Name at least one field in a template, like <code>{"{token}"}</code>.
        </Typography>
      ) : null}
      {fieldNames
        .filter((field) => FIELD_NAME_PATTERN.test(field))
        .map((field) => {
          const draft = drafts[field];
          if (!draft) return null;
          return (
            <KeyFieldInput
              key={field}
              field={{ name: field, label: field, env: "" }}
              draft={draft}
              secretNames={secretNames}
              disabled={disabled}
              onChange={(next) => {
                onDraftChange(field, next);
              }}
            />
          );
        })}
    </>
  );
}

/** The secret draft for key field `field`: the connection's saved secret, or a new one. */
export const keyDraftFor = (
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
