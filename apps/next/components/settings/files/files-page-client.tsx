"use client";

import { useState, type ComponentProps } from "react";
import { Alert, Stack } from "@mui/material";
import {
  useHasProjectPermission,
  useProjectPath,
} from "@/components/project-route-context";
import { basename } from "@/components/executions/format-artifact";
import { FileDrawer, type FileRow } from "./file-drawer";
import { FilesBrowser } from "./files-browser";
import type { FilesRow } from "./files-rows";
import type { FilesSelection } from "./files-table";
import { writeTargetOf, type WriteTarget } from "./files-upload";
import {
  FilesDropZone,
  FilesToolbarActions,
  FilesWriteDialogs,
  TargetActions,
  type ReadOnlyReason,
} from "./files-write-actions";
import {
  SAVE_EXPIRED,
  SAVE_NO_PERMISSION,
  SaveToFilesAction,
  SaveToFilesAlerts,
  SaveToFilesDialogs,
} from "./save-to-files";
import { useFilesWrites } from "./use-files-writes";
import { useSaveToFiles, type SaveSource } from "./use-save-to-files";

type Props = Omit<
  ComponentProps<typeof FilesBrowser>,
  "onOpenFile" | "toolbarActions" | "tableWrites"
>;

type Selected = Record<string, WriteTarget>;

const NO_PERMISSION = "You need permission to write files in this project.";
const RUNS_READ_ONLY = "Run outputs are read-only.";

type RunOutputEntry = Extract<FileRow["entry"], { type: "output" }>;

const outputOf = (row: FilesRow): RunOutputEntry | null =>
  row.type === "file" && row.entry.type === "output" ? row.entry : null;

const artifactSource = (output: RunOutputEntry): SaveSource => ({
  kind: "artifact",
  id: output.artifactId,
  name: basename(output.relativeStorePath),
});

const fileTarget = (row: FilesRow): WriteTarget | null => {
  const target = writeTargetOf(row);
  return target?.type === "file" ? target : null;
};

const fileSelection = (
  selected: Selected,
  setSelected: (update: (current: Selected) => Selected) => void,
): FilesSelection => ({
  isSelectable: (row) => fileTarget(row) !== null,
  isSelected: (row) => {
    const target = fileTarget(row);
    return target !== null && target.path in selected;
  },
  onToggle: (row) => {
    const target = fileTarget(row);
    if (target === null) return;
    setSelected((current) => {
      const { [target.path]: removed, ...rest } = current;
      return removed ? rest : { ...current, [target.path]: target };
    });
  },
  onToggleAll: (rows, select) => {
    setSelected(() =>
      select
        ? Object.fromEntries(
            rows.flatMap((row) => {
              const target = fileTarget(row);
              return target ? [[target.path, target]] : [];
            }),
          )
        : {},
    );
  },
});

/**
 * Settings → Files in the browser: the file browser, the drawer a file
 * opens in, and uploading (with the button or by dropping files on the
 * table), renaming, moving and deleting. Writing needs `files:write`, and
 * nothing under `/runs` can be written; a run output there can be saved to
 * Files instead.
 */
export function FilesPageClient(props: Props) {
  const projectPath = useProjectPath();
  const canWrite = useHasProjectPermission("files:write");
  const [openRow, setOpenRow] = useState<FileRow | null>(null);
  const [selected, setSelected] = useState<Selected>({});
  const writes = useFilesWrites(props.projectId, {
    onPathsGone: (paths) => {
      setSelected((current) =>
        Object.fromEntries(
          Object.entries(current).filter(([path]) => !paths.includes(path)),
        ),
      );
      setOpenRow((row) =>
        row?.entry.type === "file" && paths.includes(row.entry.path)
          ? null
          : row,
      );
    },
  });

  const saves = useSaveToFiles(props.projectId);

  const { location } = props.view;
  const readOnly: ReadOnlyReason =
    location.area === "runs" ? RUNS_READ_ONLY : canWrite ? null : NO_PERMISSION;
  const targetReadOnly: ReadOnlyReason = canWrite ? null : NO_PERMISSION;
  const folder = location.area === "project" ? location.path : "/";
  const selectedTargets = Object.values(selected);

  const startUpload = (files: File[]) => {
    writes.open({ kind: "upload", files, folder });
  };

  const actionsFor = (target: WriteTarget, variant: "icons" | "buttons") => (
    <TargetActions
      target={target}
      readOnly={targetReadOnly}
      variant={variant}
      onMove={() => {
        writes.open({ kind: "move", target });
      }}
      onDelete={() => {
        writes.open({ kind: "delete", targets: [target] });
      }}
    />
  );

  const saveActions = (output: RunOutputEntry, variant: "icon" | "button") => {
    const disabledReason = output.expired
      ? SAVE_EXPIRED
      : canWrite
        ? null
        : SAVE_NO_PERMISSION;
    const sources = [
      artifactSource(output),
      ...(variant === "button" && output.bundle
        ? [
            {
              kind: "bundle" as const,
              id: output.bundle.id,
              name: output.bundle.name,
            },
          ]
        : []),
    ];
    return sources.map((source) => (
      <SaveToFilesAction
        key={source.kind}
        source={source}
        variant={variant}
        disabledReason={disabledReason}
        onSave={() => {
          saves.open(source);
        }}
      />
    ));
  };

  const drawerTarget = openRow === null ? null : writeTargetOf(openRow);
  const drawerOutput = openRow === null ? null : outputOf(openRow);
  const drawerActions =
    drawerTarget !== null
      ? actionsFor(drawerTarget, "buttons")
      : drawerOutput !== null
        ? saveActions(drawerOutput, "button")
        : null;

  return (
    <Stack spacing={2}>
      {writes.successMessage ? (
        <Alert severity="success">{writes.successMessage}</Alert>
      ) : null}
      {writes.dialog === null && writes.errorMessage ? (
        <Alert severity="error">{writes.errorMessage}</Alert>
      ) : null}
      <SaveToFilesAlerts saves={saves} />
      <FilesDropZone enabled={readOnly === null} onDropFiles={startUpload}>
        <FilesBrowser
          {...props}
          onOpenFile={setOpenRow}
          toolbarActions={
            <FilesToolbarActions
              readOnly={readOnly}
              selected={selectedTargets.length}
              onUpload={startUpload}
              onDeleteSelected={() => {
                writes.open({ kind: "delete", targets: selectedTargets });
              }}
            />
          }
          tableWrites={{
            ...(readOnly === null && !props.view.q
              ? { selection: fileSelection(selected, setSelected) }
              : {}),
            rowActions: (row) => {
              const output = outputOf(row);
              if (output !== null) return saveActions(output, "icon");
              const target = writeTargetOf(row);
              return target === null ? null : actionsFor(target, "icons");
            },
          }}
        />
      </FilesDropZone>
      <FileDrawer
        projectId={props.projectId}
        row={openRow}
        projectPath={projectPath}
        onClose={() => {
          setOpenRow(null);
        }}
        {...(drawerActions === null ? {} : { actions: drawerActions })}
      />
      <FilesWriteDialogs writes={writes} />
      <SaveToFilesDialogs saves={saves} />
    </Stack>
  );
}
