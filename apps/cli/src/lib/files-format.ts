import { formatStoreBytes } from "./store-format";

/**
 * Text rendering for `scarn files`: folder listings (short and `-l`), run
 * output levels under `/runs`, the usage figures and the refusal lines.
 * Times are shown in UTC, like the run folder names the API computes.
 */

export type FileKind = "generic" | "playwright-trace" | "video" | "image";

export interface FileView {
  type: "file";
  id: string;
  path: string;
  name: string;
  revision: number;
  sizeBytes: number;
  contentType: string;
  kind: FileKind;
  updatedAt: string;
  updatedByUserId: string | null;
  updatedByTaskRunId: string | null;
}

export interface FolderView {
  type: "folder";
  name: string;
  path: string;
  updatedAt: string;
  fileCount: number;
  sizeBytes: number;
}

export type FileEntryView = FileView | FolderView;

/** A `/runs` level that holds more levels: pipelines, runs, steps, folders. */
export interface RunLevelView {
  type:
    | "pipeline"
    | "other"
    | "pipelineRun"
    | "step"
    | "task"
    | "taskRun"
    | "folder";
  name: string;
  updatedAt: string;
  outputCount: number;
}

export interface RunOutputView {
  type: "output";
  name: string;
  path: string;
  artifactId: string;
  taskRunId: string;
  sizeBytes: number | null;
  kind: FileKind;
  updatedAt: string;
  expiresAt: string;
  expired: boolean;
}

export type RunEntryView = RunLevelView | RunOutputView;

export interface FilesUsageView {
  files: number;
  bytes: number;
  limits: {
    maxFiles: number | null;
    maxFileSizeBytes: number;
    maxStorageBytes: number | null;
  };
}

export interface FilesErrorBody {
  status?: number | undefined;
  title?: string | undefined;
  detail?: string | undefined;
  code?: string | undefined;
  meta?: Record<string, unknown> | undefined;
}

const SHORT_ID_LENGTH = 8;

const formatCount = (count: number) => count.toLocaleString("en-US");

const plural = (count: number, one: string, many: string) =>
  `${formatCount(count)} ${count === 1 ? one : many}`;

/** `2026-12-20T14:05:09.000Z` → `2026-12-20 14:05`, in UTC. */
export function formatFileTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().slice(0, 16).replace("T", " ");
}

/** Who last wrote a file: `user:<id>` or `task-run:<id>`, ids shortened. */
export function formatFileWriter(
  file: Pick<FileView, "updatedByUserId" | "updatedByTaskRunId">,
): string {
  const short = (id: string) => id.slice(-SHORT_ID_LENGTH);
  if (file.updatedByTaskRunId !== null) {
    return `task-run:${short(file.updatedByTaskRunId)}`;
  }
  if (file.updatedByUserId !== null) {
    return `user:${short(file.updatedByUserId)}`;
  }
  return "-";
}

function table(rows: readonly (readonly string[])[]): string[] {
  const widths = rows[0]?.map((_, column) =>
    Math.max(...rows.map((row) => row[column]?.length ?? 0)),
  );
  return rows.map((row) =>
    row
      .map((cell, column) =>
        column === row.length - 1 ? cell : cell.padEnd(widths?.[column] ?? 0),
      )
      .join("  "),
  );
}

const displayName = (entry: { type: string; name: string }) =>
  entry.type === "file" || entry.type === "output"
    ? entry.name
    : `${entry.name}/`;

/** `scarn files ls`: one name per line, or a table with `long`. */
export function formatFileEntries(
  folder: string,
  entries: readonly FileEntryView[],
  options: { long: boolean },
): string[] {
  if (entries.length === 0) return [`${folder} is empty.`];
  if (!options.long) return entries.map(displayName);
  return table([
    ["NAME", "SIZE", "MODIFIED", "BY"],
    ...entries.map((entry) =>
      entry.type === "folder"
        ? [
            displayName(entry),
            formatStoreBytes(entry.sizeBytes),
            formatFileTime(entry.updatedAt),
            plural(entry.fileCount, "file", "files"),
          ]
        : [
            entry.name,
            formatStoreBytes(entry.sizeBytes),
            formatFileTime(entry.updatedAt),
            formatFileWriter(entry),
          ],
    ),
  ]);
}

/** `scarn files ls /runs/...`: levels end in `/`; outputs show expiry. */
export function formatRunEntries(
  folder: string,
  entries: readonly RunEntryView[],
  options: { long: boolean },
): string[] {
  if (entries.length === 0) return [`${folder} is empty.`];
  if (!options.long) return entries.map(displayName);
  return table([
    ["NAME", "SIZE", "MODIFIED", "DETAILS"],
    ...entries.map((entry) =>
      entry.type === "output"
        ? [
            entry.name,
            entry.sizeBytes === null ? "-" : formatStoreBytes(entry.sizeBytes),
            formatFileTime(entry.updatedAt),
            entry.expired
              ? "expired"
              : `expires ${formatFileTime(entry.expiresAt)}`,
          ]
        : [
            displayName(entry),
            "-",
            formatFileTime(entry.updatedAt),
            plural(entry.outputCount, "output", "outputs"),
          ],
    ),
  ]);
}

function percent(current: number, limit: number): string {
  if (limit <= 0) return "100%";
  const share = (current / limit) * 100;
  if (share > 0 && share < 0.1) return "<0.1%";
  return `${share.toFixed(1)}%`;
}

/** `scarn files usage`: each figure as `current / limit (pct)`. */
export function formatFilesUsage(usage: FilesUsageView): string[] {
  const { maxFiles, maxFileSizeBytes, maxStorageBytes } = usage.limits;
  const files =
    maxFiles === null
      ? `${formatCount(usage.files)} (no limit)`
      : `${formatCount(usage.files)} / ${formatCount(maxFiles)} (${percent(usage.files, maxFiles)})`;
  const bytes =
    maxStorageBytes === null
      ? `${formatStoreBytes(usage.bytes)} (no limit)`
      : `${formatStoreBytes(usage.bytes)} / ${formatStoreBytes(maxStorageBytes)} (${percent(usage.bytes, maxStorageBytes)})`;
  const lines = [
    `Files:     ${files}`,
    `Storage:   ${bytes}`,
    `Max file:  ${formatStoreBytes(maxFileSizeBytes)}`,
  ];
  if (maxStorageBytes !== null) {
    lines.push(
      "The storage limit is the organization's, shared with artifacts, logs, sessions and the store.",
    );
  }
  return lines;
}

/** The line under a refused request's summary when it hit a cap. */
export function formatFilesRefusal(error: FilesErrorBody): string[] {
  const { current, limit } = error.meta ?? {};
  if (typeof current !== "number" || typeof limit !== "number") return [];
  const inBytes = error.code === "USAGE_LIMIT_EXCEEDED_STORAGE";
  const show = inBytes
    ? formatStoreBytes
    : (count: number) => plural(count, "file", "files");
  return [`  current ${show(current)} / limit ${show(limit)}`];
}
