"use client";

import {
  Button,
  IconButton,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";

/**
 * Header and query-string templates for an HTTP connection's key, like
 * `Authorization: Bearer {token}` or `api_key={key}`. Each `{field}` is
 * filled from a project secret on every call.
 */
export type TemplateRow = { name: string; template: string };

const PLACEHOLDER_PATTERN = /\{([^{}]*)\}/gu;
const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u;
const QUERY_KEY_PATTERN = /^[A-Za-z0-9_.\-[\]]+$/u;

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

export function TemplateRows({
  kind,
  rows,
  disabled,
  onChange,
}: {
  kind: "header" | "query";
  rows: TemplateRow[];
  disabled: boolean;
  onChange: (rows: TemplateRow[]) => void;
}) {
  const title = kind === "header" ? "Headers" : "Query-string keys";
  const nameLabel = kind === "header" ? "Header" : "Query key";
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
            label={
              kind === "header" ? "Value template" : "Query value template"
            }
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
        {kind === "header" ? "Add header" : "Add query key"}
      </Button>
    </Stack>
  );
}
