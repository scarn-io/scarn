"use client";

import {
  Alert,
  Button,
  Checkbox,
  FormControlLabel,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useMemo, useState } from "react";
import type {
  AnyJsonObject,
  AnyJsonValue,
} from "@scarn/core/common/contracts/json";
import { colors } from "@scarn/design-tokens";
import type { LibraryOptionsIssue } from "./library-options-issues";
import {
  optionFields,
  optionValues,
  toOptions,
  type OptionField,
  type OptionValues,
} from "./options-form-model";

function OptionInput({
  field,
  value,
  error,
  disabled,
  onChange,
}: {
  field: OptionField;
  value: string | boolean;
  error: string | null;
  disabled: boolean;
  onChange: (value: string | boolean) => void;
}) {
  if (field.kind === "boolean") {
    return (
      <Stack>
        <FormControlLabel
          control={
            <Checkbox
              size="small"
              checked={value === true}
              disabled={disabled}
              onChange={(event) => {
                onChange(event.target.checked);
              }}
            />
          }
          label={field.label}
          slotProps={{ typography: { sx: { fontSize: 13.5 } } }}
        />
        {error === null ? null : (
          <Typography sx={{ fontSize: 12, color: "error.main" }}>
            {error}
          </Typography>
        )}
      </Stack>
    );
  }
  const helper = error ?? field.description ?? undefined;
  return (
    <TextField
      size="small"
      fullWidth
      label={field.label}
      required={field.required}
      disabled={disabled}
      value={typeof value === "string" ? value : ""}
      error={error !== null}
      helperText={helper}
      select={field.kind === "select"}
      type={field.kind === "number" ? "number" : "text"}
      multiline={field.kind === "json"}
      minRows={field.kind === "json" ? 2 : undefined}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    >
      {field.kind === "select"
        ? [
            ...(field.required ? [] : [""]),
            ...field.choices,
          ].map((choice) => (
            <MenuItem key={choice} value={choice}>
              {choice === "" ? "—" : choice}
            </MenuItem>
          ))
        : null}
    </TextField>
  );
}

/**
 * A library pick's options, as a form built from the entry's JSON Schema
 * and prefilled from the options the latest draft was picked with.
 * Applying posts them as the next draft (`onApply`), which redraws the
 * graph; the server's issues show under their fields, or as a list. It
 * renders nothing when the schema has no properties. Keyed by draft, it
 * starts afresh on each new draft.
 */
export function LibraryOptionsForm({
  schema,
  options,
  busy,
  submitLabel = "Apply options",
  onApply,
}: {
  schema: AnyJsonObject;
  options: AnyJsonValue;
  busy: boolean;
  submitLabel?: string;
  onApply: (options: AnyJsonObject) => Promise<LibraryOptionsIssue[] | null>;
}) {
  const fields = useMemo(() => optionFields(schema), [schema]);
  const [values, setValues] = useState<OptionValues>(() =>
    optionValues(fields, options),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [issues, setIssues] = useState<LibraryOptionsIssue[]>([]);

  if (fields.length === 0) return null;

  const names = new Set(fields.map((field) => field.name));
  const fieldOf = (path: string) => path.split(".")[0] ?? "";
  const loose = issues.filter((issue) => !names.has(fieldOf(issue.path)));
  const issueFor = (name: string) =>
    issues.find((issue) => fieldOf(issue.path) === name)?.message ?? null;

  const apply = () => {
    const result = toOptions(fields, values);
    if (!result.ok) {
      setErrors(result.errors);
      setIssues([]);
      return;
    }
    setErrors({});
    void onApply(result.options).then((refused) => {
      setIssues(refused ?? []);
    });
  };

  return (
    <Stack
      component="form"
      aria-label="Options"
      spacing={1.5}
      onSubmit={(event) => {
        event.preventDefault();
        apply();
      }}
      sx={{
        p: 1.75,
        borderRadius: 1.5,
        border: 1,
        borderColor: colors.borderMuted,
        bgcolor: colors.bg,
      }}
    >
      <Typography sx={{ fontSize: 13.5, fontWeight: 600 }}>Options</Typography>
      {fields.map((field) => (
        <OptionInput
          key={field.name}
          field={field}
          value={values[field.name] ?? ""}
          error={errors[field.name] ?? issueFor(field.name)}
          disabled={busy}
          onChange={(value) => {
            setValues((current) => ({ ...current, [field.name]: value }));
          }}
        />
      ))}
      {loose.length === 0 ? null : (
        <Alert severity="error">
          {loose.map((issue) => (
            <div key={`${issue.path}:${issue.message}`}>
              {issue.path === "" ? issue.message : `${issue.path}: ${issue.message}`}
            </div>
          ))}
        </Alert>
      )}
      <Stack direction="row">
        <Button type="submit" size="small" variant="outlined" disabled={busy}>
          {submitLabel}
        </Button>
      </Stack>
    </Stack>
  );
}
