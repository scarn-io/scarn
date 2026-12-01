/**
 * The run cache: API reads kept in `.scarn/cache/` in the run's workspace,
 * one file per tool and request, so repeat reads cost a revalidation (or
 * nothing, for immutable entries) and survive a brief API outage.
 *
 * Keys are the tool name plus the canonical request; callers must keep the
 * claim token and API URL out of the request, so they never reach disk.
 */
import { createHash, randomUUID } from "node:crypto";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

export const RUN_CACHE_RELATIVE_DIR = ".scarn/cache";

export const DEFAULT_RUN_CACHE_MAX_BYTES = 50 * 1024 * 1024;

type CacheEntry = {
  etag: string | null;
  fetchedAt: string;
  immutable: boolean;
  body: string;
};

export type CachedRead = {
  body: string;
  source: "cache" | "revalidated" | "fetched" | "stale";
  fetchedAt: string;
};

export type RunCacheFetchResult =
  | { status: "unchanged" }
  | { status: "ok"; body: string; etag: string | null; immutable: boolean };

export type RunCacheKey = { tool: string; request: Record<string, unknown> };

export type RunCache = {
  read(
    key: RunCacheKey,
    fetch: (etag: string | null) => Promise<RunCacheFetchResult>,
  ): Promise<CachedRead>;
};

/**
 * Thrown by a read's fetch when the API answered but refused (a 4xx, say a
 * lapsed lease): the cache passes it on instead of serving a stale copy.
 */
export class RunCacheRefusal extends Error {
  override name = "RunCacheRefusal";
}

export function createRunCache(options: {
  root: string;
  maxBytes?: number;
  now?: () => Date;
}): RunCache {
  const cacheDir = path.join(options.root, RUN_CACHE_RELATIVE_DIR);
  const maxBytes = options.maxBytes ?? DEFAULT_RUN_CACHE_MAX_BYTES;
  const now = options.now ?? (() => new Date());

  return {
    async read(key, fetch) {
      const file = path.join(
        cacheDir,
        safeSegment(key.tool),
        `${requestHash(key.request)}.json`,
      );
      const cached = await readEntry(file);
      if (cached?.immutable === true) {
        return {
          body: cached.body,
          source: "cache",
          fetchedAt: cached.fetchedAt,
        };
      }

      let result: RunCacheFetchResult;
      try {
        result = await fetch(cached?.etag ?? null);
      } catch (error) {
        if (cached === null || error instanceof RunCacheRefusal) {
          throw error;
        }
        return {
          body: cached.body,
          source: "stale",
          fetchedAt: cached.fetchedAt,
        };
      }

      if (result.status === "unchanged") {
        if (cached === null) {
          throw new Error(
            `${key.tool}: the API answered "unchanged" but there is no cached copy`,
          );
        }
        return {
          body: cached.body,
          source: "revalidated",
          fetchedAt: cached.fetchedAt,
        };
      }

      const entry: CacheEntry = {
        etag: result.etag,
        fetchedAt: now().toISOString(),
        immutable: result.immutable,
        body: result.body,
      };
      try {
        await writeAtomically(file, JSON.stringify(entry));
        await evictOverCap(cacheDir, maxBytes);
      } catch (error) {
        console.warn(
          `[run-cache] could not write ${key.tool} entry: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      return {
        body: entry.body,
        source: "fetched",
        fetchedAt: entry.fetchedAt,
      };
    },
  };
}

/** The first line of a tool's output: how fresh the read is. */
export function freshnessLine(read: CachedRead): string {
  switch (read.source) {
    case "fetched":
      return `Fetched ${read.fetchedAt}`;
    case "cache":
    case "revalidated":
      return `Unchanged since ${read.fetchedAt}`;
    case "stale":
      return `May be stale: fetched ${read.fetchedAt}, the API could not be reached`;
  }
}

/** JSON with sorted keys and undefined values dropped. */
export function canonicalJson(request: Record<string, unknown>): string {
  return JSON.stringify(sortKeys(request));
}

// eslint-disable-next-line local/no-unknown-parameter-type -- walks arbitrary JSON request values
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, entry]) => entry !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([name, entry]) => [name, sortKeys(entry)]),
    );
  }
  return value;
}

function requestHash(request: Record<string, unknown>): string {
  return createHash("sha256").update(canonicalJson(request)).digest("hex");
}

function safeSegment(tool: string): string {
  return tool.replace(/[^A-Za-z0-9._-]/g, "_");
}

async function readEntry(file: string): Promise<CacheEntry | null> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    return null;
  }
  try {
    const parsed = JSON.parse(text) as Partial<CacheEntry> | null;
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      typeof parsed.body !== "string" ||
      typeof parsed.fetchedAt !== "string" ||
      typeof parsed.immutable !== "boolean" ||
      (parsed.etag !== null && typeof parsed.etag !== "string")
    ) {
      return null;
    }
    return {
      body: parsed.body,
      fetchedAt: parsed.fetchedAt,
      immutable: parsed.immutable,
      etag: parsed.etag ?? null,
    };
  } catch {
    return null;
  }
}

async function writeAtomically(file: string, contents: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, contents);
    await rename(temp, file);
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    throw error;
  }
}

async function evictOverCap(cacheDir: string, maxBytes: number): Promise<void> {
  const entries = await listEntries(cacheDir);
  let total = entries.reduce((sum, entry) => sum + entry.size, 0);
  if (total <= maxBytes) {
    return;
  }
  entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
  for (const entry of entries) {
    if (total <= maxBytes) {
      break;
    }
    await unlink(entry.file).catch(() => undefined);
    total -= entry.size;
  }
}

async function listEntries(
  cacheDir: string,
): Promise<{ file: string; size: number; mtimeMs: number }[]> {
  let names: string[];
  try {
    names = await readdir(cacheDir, { recursive: true });
  } catch {
    return [];
  }
  const entries = await Promise.all(
    names
      .filter((name) => name.endsWith(".json"))
      .map(async (name) => {
        const file = path.join(cacheDir, name);
        try {
          const info = await stat(file);
          return { file, size: info.size, mtimeMs: info.mtimeMs };
        } catch {
          return null;
        }
      }),
  );
  return entries.filter((entry) => entry !== null);
}
