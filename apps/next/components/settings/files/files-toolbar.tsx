"use client";

import { useState, type ReactNode } from "react";
import {
  IconButton,
  InputAdornment,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import CloseIcon from "@mui/icons-material/Close";
import { FILE_KINDS, type FileKind, type FilesView } from "./files-location";
import { kindLabel } from "./files-rows";

const ANY_KIND = "any";

/**
 * Search, which looks through the whole project (its files and `/runs`) by
 * name and path, and the kind filter for a project folder, both URL state,
 * plus an `actions` slot on the right. Under `/runs` the kind filter gives
 * way to a note that run outputs are read-only.
 */
export function FilesToolbar({
  view,
  onFilterChange,
  actions,
}: {
  view: FilesView;
  onFilterChange: (filter: { q: string; kind: FileKind | null }) => void;
  actions?: ReactNode;
}) {
  const [query, setQuery] = useState(view.q);
  const isRuns = view.location.area === "runs";

  return (
    <Stack
      direction="row"
      spacing={1.5}
      useFlexGap
      flexWrap="wrap"
      alignItems="center"
    >
      <Stack
        component="form"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          onFilterChange({ q: query.trim(), kind: view.kind });
        }}
        sx={{ flex: 1, minWidth: 200, maxWidth: 360 }}
      >
        <TextField
          size="small"
          placeholder="Search all files"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          slotProps={{
            htmlInput: { "aria-label": "Search all files" },
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" />
                </InputAdornment>
              ),
              endAdornment: view.q ? (
                <InputAdornment position="end">
                  <IconButton
                    size="small"
                    aria-label="Clear search"
                    onClick={() => {
                      setQuery("");
                      onFilterChange({ q: "", kind: view.kind });
                    }}
                  >
                    <CloseIcon fontSize="small" />
                  </IconButton>
                </InputAdornment>
              ) : null,
            },
          }}
        />
      </Stack>
      {view.q ? null : isRuns ? (
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
          Outputs your runs wrote. They are read-only, and expire with your
          plan&apos;s retention.
        </Typography>
      ) : (
        <TextField
          select
          size="small"
          label="Kind"
          value={view.kind ?? ANY_KIND}
          onChange={(event) => {
            const next = event.target.value;
            onFilterChange({
              q: view.q,
              kind: next === ANY_KIND ? null : (next as FileKind),
            });
          }}
          sx={{ minWidth: 160 }}
        >
          <MenuItem value={ANY_KIND}>Any kind</MenuItem>
          {FILE_KINDS.map((kind) => (
            <MenuItem key={kind} value={kind}>
              {kindLabel(kind)}
            </MenuItem>
          ))}
        </TextField>
      )}
      {actions ? (
        <Stack direction="row" spacing={1} sx={{ ml: "auto" }}>
          {actions}
        </Stack>
      ) : null}
    </Stack>
  );
}
