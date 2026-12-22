"use client";

import NextLink from "next/link";
import type { ReactNode } from "react";
import {
  Box,
  Card,
  Checkbox,
  Link,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TableSortLabel,
  Tooltip,
  Typography,
} from "@mui/material";
import FolderOutlinedIcon from "@mui/icons-material/FolderOutlined";
import InsertDriveFileOutlinedIcon from "@mui/icons-material/InsertDriveFileOutlined";
import {
  formatAbsoluteTime,
  formatRelativeTime,
} from "@/components/work-items/comment-presentation";
import type { FilesLocation, FilesSort } from "./files-location";
import { expiryLabel, type FilesRow } from "./files-rows";

/** Hidden below `md`: Kind and Modified by. */
const secondaryColumn = {
  "data-hide-below": "md",
  sx: { display: { xs: "none", md: "table-cell" } },
} as const;

function SortHeader({
  label,
  column,
  sort,
  onSortChange,
}: {
  label: string;
  column: FilesSort;
  sort: FilesSort;
  onSortChange: (sort: FilesSort) => void;
}) {
  const active = sort === column;
  const direction = column === "modified" ? "desc" : "asc";
  return (
    <TableCell
      sortDirection={active ? direction : false}
      sx={column === "name" ? undefined : { whiteSpace: "nowrap" }}
    >
      <TableSortLabel
        active={active}
        direction={direction}
        onClick={() => {
          onSortChange(column);
        }}
      >
        {label}
      </TableSortLabel>
    </TableCell>
  );
}

function RowName({
  row,
  hrefOf,
  onOpenFile,
}: {
  row: FilesRow;
  hrefOf: (location: FilesLocation) => string;
  onOpenFile: ((row: Extract<FilesRow, { type: "file" }>) => void) | undefined;
}) {
  const Icon =
    row.type === "folder" ? FolderOutlinedIcon : InsertDriveFileOutlinedIcon;
  const name =
    row.type === "folder" ? (
      <Link
        component={NextLink}
        href={hrefOf(row.location)}
        underline="hover"
        color="inherit"
        sx={{ fontWeight: 600 }}
      >
        {row.name}
      </Link>
    ) : onOpenFile ? (
      <Link
        component="button"
        type="button"
        underline="hover"
        color="inherit"
        onClick={() => {
          onOpenFile(row);
        }}
        sx={{ textAlign: "left", verticalAlign: "baseline" }}
      >
        {row.name}
      </Link>
    ) : (
      <span>{row.name}</span>
    );
  return (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
      <Icon
        fontSize="small"
        sx={{
          color: row.type === "folder" ? "primary.main" : "text.secondary",
          flexShrink: 0,
        }}
      />
      <Box sx={{ minWidth: 0, wordBreak: "break-word" }}>
        <Typography variant="body2" component="div">
          {name}
        </Typography>
        {row.detail ? (
          <Link
            component={NextLink}
            href={hrefOf(row.detail.folder)}
            variant="caption"
            color="text.secondary"
            underline="hover"
            title="Open the folder it is in"
            sx={{ display: "block" }}
          >
            {row.detail.path}
          </Link>
        ) : null}
        {row.detail?.snippet ? (
          <Typography
            variant="caption"
            color="text.secondary"
            component="div"
            sx={{ fontStyle: "italic" }}
          >
            {row.detail.snippet}
          </Typography>
        ) : null}
        {row.expiresAt === null ? null : (
          <Typography
            variant="caption"
            color={row.expired ? "text.disabled" : "text.secondary"}
          >
            {expiryLabel(row.expiresAt, row.expired)}
          </Typography>
        )}
      </Box>
    </Stack>
  );
}

/** Checkboxes on the rows that can be picked, for acting on several at once. */
export type FilesSelection = {
  isSelectable: (row: FilesRow) => boolean;
  isSelected: (row: FilesRow) => boolean;
  onToggle: (row: FilesRow) => void;
  onToggleAll: (rows: FilesRow[], selected: boolean) => void;
};

function SelectAllCell({
  rows,
  selection,
}: {
  rows: FilesRow[];
  selection: FilesSelection;
}) {
  const selectable = rows.filter(selection.isSelectable);
  const count = selectable.filter(selection.isSelected).length;
  return (
    <TableCell padding="checkbox">
      <Checkbox
        size="small"
        disabled={selectable.length === 0}
        checked={selectable.length > 0 && count === selectable.length}
        indeterminate={count > 0 && count < selectable.length}
        onChange={(event) => {
          selection.onToggleAll(selectable, event.target.checked);
        }}
        slotProps={{ input: { "aria-label": "Select all files" } }}
      />
    </TableCell>
  );
}

/**
 * A folder's entries, GitHub-style: folders first, then files, with Name,
 * Last modified, Size, Kind and Modified by. The Name and Last modified
 * headers switch the sort. Folder names link to the folder; file names call
 * `onOpenFile` when given. Expired run outputs are greyed out. `selection`
 * adds a checkbox column and `rowActions` a trailing actions column. With
 * no `sort` (search results keep their own order) the headers don't sort.
 */
export function FilesTable({
  rows,
  sort,
  label,
  onSortChange,
  hrefOf,
  onOpenFile,
  selection,
  rowActions,
}: {
  rows: FilesRow[];
  sort: FilesSort | null;
  label: string;
  onSortChange: (sort: FilesSort) => void;
  hrefOf: (location: FilesLocation) => string;
  onOpenFile?: (row: Extract<FilesRow, { type: "file" }>) => void;
  selection?: FilesSelection;
  rowActions?: (row: FilesRow) => ReactNode;
}) {
  return (
    <TableContainer component={Card} variant="outlined">
      <Table size="small" aria-label={label}>
        <TableHead>
          <TableRow>
            {selection ? (
              <SelectAllCell rows={rows} selection={selection} />
            ) : null}
            {sort === null ? (
              <>
                <TableCell>Name</TableCell>
                <TableCell sx={{ whiteSpace: "nowrap" }}>
                  Last modified
                </TableCell>
              </>
            ) : (
              <>
                <SortHeader
                  label="Name"
                  column="name"
                  sort={sort}
                  onSortChange={onSortChange}
                />
                <SortHeader
                  label="Last modified"
                  column="modified"
                  sort={sort}
                  onSortChange={onSortChange}
                />
              </>
            )}
            <TableCell sx={{ whiteSpace: "nowrap" }}>Size</TableCell>
            <TableCell {...secondaryColumn}>Kind</TableCell>
            <TableCell
              data-hide-below="md"
              sx={{
                display: { xs: "none", md: "table-cell" },
                whiteSpace: "nowrap",
              }}
            >
              Modified by
            </TableCell>
            {rowActions ? <TableCell align="right">Actions</TableCell> : null}
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((row) => (
            <TableRow
              key={row.key}
              hover
              aria-label={row.name}
              data-expired={row.expired ? "true" : undefined}
              sx={row.expired ? { opacity: 0.5 } : undefined}
            >
              {selection ? (
                <TableCell padding="checkbox">
                  {selection.isSelectable(row) ? (
                    <Checkbox
                      size="small"
                      checked={selection.isSelected(row)}
                      onChange={() => {
                        selection.onToggle(row);
                      }}
                      slotProps={{
                        input: { "aria-label": `Select ${row.name}` },
                      }}
                    />
                  ) : null}
                </TableCell>
              ) : null}
              <TableCell sx={{ maxWidth: 360 }}>
                <RowName row={row} hrefOf={hrefOf} onOpenFile={onOpenFile} />
              </TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>
                {row.updatedAt === null ? (
                  <Typography variant="body2" color="text.secondary">
                    —
                  </Typography>
                ) : (
                  <Tooltip title={formatAbsoluteTime(row.updatedAt)}>
                    <Typography
                      variant="body2"
                      color="text.secondary"
                      component="span"
                    >
                      {formatRelativeTime(row.updatedAt)}
                    </Typography>
                  </Tooltip>
                )}
              </TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>
                <Typography variant="body2" color="text.secondary">
                  {row.size}
                </Typography>
              </TableCell>
              <TableCell {...secondaryColumn}>
                <Typography variant="body2" color="text.secondary">
                  {row.kind}
                </Typography>
              </TableCell>
              <TableCell {...secondaryColumn}>
                <Typography variant="body2" color="text.secondary">
                  {row.modifiedBy}
                </Typography>
              </TableCell>
              {rowActions ? (
                <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                  {rowActions(row)}
                </TableCell>
              ) : null}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
