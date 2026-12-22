/**
 * Text rendering for `scarn store`: entry and namespace tables, the usage
 * summary every listing ends with, and the lines a refused write prints.
 */

export interface StoreEntryView {
  namespace: string;
  key: string;
  value: unknown;
  version: number;
  sizeBytes: number;
  expiresAt: string | null;
  updatedAt: string;
}

export interface StoreNamespaceView {
  namespace: string;
  entries: number;
  bytes: number;
}

export interface StoreUsageView {
  entries: number;
  bytes: number;
  limits: { maxEntries: number | null; maxStorageBytes: number | null };
}

export interface StoreErrorBody {
  status?: number | undefined;
  title?: string | undefined;
  detail?: string | undefined;
  code?: string | undefined;
  failures?: readonly { key: string; code: string }[] | undefined;
  meta?: Record<string, unknown> | undefined;
}

const BYTE_UNITS = ["KiB", "MiB", "GiB", "TiB"] as const;

/** `512 B`, `3.4 KiB`, `1 GiB`: binary units, one decimal unless whole. */
export function formatStoreBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  let value = bytes;
  let unit: string = "B";
  for (const next of BYTE_UNITS) {
    if (value < 1024) break;
    value /= 1024;
    unit = next;
  }
  const rounded = Number.isInteger(value) ? String(value) : value.toFixed(1);
  return `${rounded} ${unit}`;
}

const formatCount = (count: number) => count.toLocaleString("en-US");

function percent(current: number, limit: number): string {
  if (limit <= 0) return "100%";
  const share = (current / limit) * 100;
  if (share > 0 && share < 0.1) return "<0.1%";
  return `${share.toFixed(1)}%`;
}

const plural = (count: number, one: string, many: string) =>
  `${formatCount(count)} ${count === 1 ? one : many}`;

/**
 * The line a listing ends with, e.g.
 * `12 entries, 3.4 KiB · limit 10,000 entries (0.1%) · storage limit 1 GiB`.
 */
export function formatStoreSummary(usage: StoreUsageView): string {
  const { maxEntries, maxStorageBytes } = usage.limits;
  const entryLimit =
    maxEntries === null
      ? "entry limit (no limit)"
      : `limit ${formatCount(maxEntries)} entries (${percent(usage.entries, maxEntries)})`;
  const storageLimit =
    maxStorageBytes === null
      ? "storage limit (no limit)"
      : `storage limit ${formatStoreBytes(maxStorageBytes)}`;
  return [
    `${plural(usage.entries, "entry", "entries")}, ${formatStoreBytes(usage.bytes)}`,
    entryLimit,
    storageLimit,
  ].join(" · ");
}

/** `scarn store usage`: each figure as `current / limit (pct)`. */
export function formatStoreUsage(usage: StoreUsageView): string[] {
  const { maxEntries, maxStorageBytes } = usage.limits;
  const entries =
    maxEntries === null
      ? `${formatCount(usage.entries)} (no limit)`
      : `${formatCount(usage.entries)} / ${formatCount(maxEntries)} (${percent(usage.entries, maxEntries)})`;
  const bytes =
    maxStorageBytes === null
      ? `${formatStoreBytes(usage.bytes)} (no limit)`
      : `${formatStoreBytes(usage.bytes)} / ${formatStoreBytes(maxStorageBytes)} (${percent(usage.bytes, maxStorageBytes)})`;
  const lines = [`Entries:  ${entries}`, `Storage:  ${bytes}`];
  if (maxStorageBytes !== null) {
    lines.push(
      "The storage limit is the organization's, shared with artifacts, logs and sessions.",
    );
  }
  return lines;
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

export function formatStoreNamespaces(
  namespaces: readonly StoreNamespaceView[],
): string[] {
  if (namespaces.length === 0) return ["The store is empty."];
  return table([
    ["NAMESPACE", "ENTRIES", "SIZE"],
    ...namespaces.map((row) => [
      row.namespace,
      formatCount(row.entries),
      formatStoreBytes(row.bytes),
    ]),
  ]);
}

export function formatStoreEntries(
  namespace: string,
  entries: readonly StoreEntryView[],
): string[] {
  if (entries.length === 0) return [`No entries in ${namespace}.`];
  return table([
    ["KEY", "VERSION", "SIZE", "UPDATED", "EXPIRES"],
    ...entries.map((entry) => [
      entry.key,
      String(entry.version),
      formatStoreBytes(entry.sizeBytes),
      entry.updatedAt,
      entry.expiresAt ?? "never",
    ]),
  ]);
}

/** The value as pretty JSON, the form `store get` prints. */
export const formatStoreValue = (entry: Pick<StoreEntryView, "value">) =>
  JSON.stringify(entry.value, null, 2);

/**
 * The lines under a refused request's summary: each failing key with its
 * code, and the limit it hit when the body carries `meta: { current, limit }`.
 */
export function formatStoreRefusal(error: StoreErrorBody): string[] {
  const lines = (error.failures ?? []).map(
    (failure) => `  ${failure.key}: ${failure.code}`,
  );
  const { current, limit } = error.meta ?? {};
  if (typeof current === "number" && typeof limit === "number") {
    const inBytes = error.code === "USAGE_LIMIT_EXCEEDED_STORAGE";
    const show = inBytes
      ? formatStoreBytes
      : (count: number) => `${formatCount(count)} entries`;
    lines.push(`  current ${show(current)} / limit ${show(limit)}`);
  }
  return lines;
}
