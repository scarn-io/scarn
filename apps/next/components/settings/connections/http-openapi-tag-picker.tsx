"use client";

import { useState } from "react";
import {
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  Stack,
  Typography,
} from "@mui/material";
import {
  HTTP_OPERATIONS_WARNING_THRESHOLD,
  MAX_HTTP_OPERATIONS,
  type OpenApiTagCount,
} from "@scarn/sdk/connectors";
import { chosenCount, type SpecOperation } from "./http-openapi-import-model";

export type OpenApiSelection = { tags: string[]; operationIds: string[] };

const toggled = (items: ReadonlySet<string>, item: string, on: boolean) => {
  const next = new Set(items);
  if (on) next.add(item);
  else next.delete(item);
  return next;
};

/**
 * Picks which of a spec's operations to import (ADR 0040, decision 21):
 * whole tags, or single operations within a tag, with the count chosen
 * against the 40-operation warning and the 100-operation limit.
 */
export function OpenApiTagPicker({
  tags,
  operations,
  initial,
  disabled,
  onImport,
}: {
  tags: readonly OpenApiTagCount[];
  operations: readonly SpecOperation[];
  initial: OpenApiSelection;
  disabled: boolean;
  onImport: (selection: OpenApiSelection) => void;
}) {
  const [chosenTags, setChosenTags] = useState<ReadonlySet<string>>(
    () => new Set(initial.tags),
  );
  const [chosenIds, setChosenIds] = useState<ReadonlySet<string>>(
    () => new Set(initial.operationIds),
  );
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const count = chosenCount(operations, chosenTags, chosenIds);
  const tooMany = count > MAX_HTTP_OPERATIONS;

  return (
    <Stack
      spacing={1}
      component="fieldset"
      aria-label="Operations to import"
      sx={{ border: 1, borderColor: "divider", borderRadius: 1, p: 1.5 }}
    >
      <Typography variant="subtitle2" component="legend">
        Choose operations by tag
      </Typography>
      {tags.map((tag) => {
        const inTag = operations.filter((operation) =>
          operation.tags.includes(tag.name),
        );
        const expanded = open.has(tag.name);
        return (
          <Box key={tag.name}>
            <Stack direction="row" alignItems="center" spacing={1}>
              <FormControlLabel
                control={
                  <Checkbox
                    size="small"
                    checked={chosenTags.has(tag.name)}
                    disabled={disabled}
                    onChange={(event) => {
                      setChosenTags((items) =>
                        toggled(items, tag.name, event.target.checked),
                      );
                    }}
                  />
                }
                label={`${tag.name} (${String(tag.count)})`}
              />
              {inTag.some((operation) => operation.operationId) ? (
                <Button
                  size="small"
                  color="inherit"
                  aria-expanded={expanded}
                  aria-label={`${expanded ? "Hide" : "Show"} operations in ${tag.name}`}
                  onClick={() => {
                    setOpen((items) => toggled(items, tag.name, !expanded));
                  }}
                >
                  {expanded ? "Hide" : "Pick operations"}
                </Button>
              ) : null}
            </Stack>
            {expanded ? (
              <Stack sx={{ pl: 4 }}>
                {inTag.map((operation) =>
                  operation.operationId === undefined ? (
                    <Typography
                      key={operation.key}
                      variant="caption"
                      color="text.secondary"
                    >
                      {operation.key} (no operationId; pick its tag)
                    </Typography>
                  ) : (
                    <FormControlLabel
                      key={operation.key}
                      control={
                        <Checkbox
                          size="small"
                          checked={
                            chosenTags.has(tag.name) ||
                            chosenIds.has(operation.operationId)
                          }
                          disabled={disabled || chosenTags.has(tag.name)}
                          onChange={(event) => {
                            const id = operation.operationId ?? "";
                            setChosenIds((items) =>
                              toggled(items, id, event.target.checked),
                            );
                          }}
                        />
                      }
                      label={
                        <Typography variant="body2">
                          <code>{operation.key}</code>
                          {operation.summary ? ` – ${operation.summary}` : ""}
                        </Typography>
                      }
                    />
                  ),
                )}
              </Stack>
            ) : null}
          </Box>
        );
      })}
      <Typography
        variant="body2"
        color={
          tooMany
            ? "error"
            : count > HTTP_OPERATIONS_WARNING_THRESHOLD
              ? "warning.main"
              : "text.secondary"
        }
      >
        {String(count)} operation{count === 1 ? "" : "s"} chosen. Agents choose
        best from {String(HTTP_OPERATIONS_WARNING_THRESHOLD)} or fewer; a
        connection holds at most {String(MAX_HTTP_OPERATIONS)}.
      </Typography>
      <Box>
        <Button
          variant="outlined"
          size="small"
          disabled={disabled || count === 0 || tooMany}
          onClick={() => {
            onImport({ tags: [...chosenTags], operationIds: [...chosenIds] });
          }}
        >
          Import chosen operations
        </Button>
      </Box>
    </Stack>
  );
}
