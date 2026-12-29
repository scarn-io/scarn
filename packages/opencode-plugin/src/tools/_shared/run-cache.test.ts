import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, utimes } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  canonicalJson,
  createRunCache,
  freshnessLine,
  RUN_CACHE_RELATIVE_DIR,
  RunCacheRefusal,
  type RunCacheFetchResult,
} from "./run-cache";

async function tempRoot(): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), "scarn-run-cache-"));
}

async function cacheFiles(root: string): Promise<string[]> {
  const dir = path.join(root, RUN_CACHE_RELATIVE_DIR);
  const names = await readdir(dir, { recursive: true });
  return names
    .map((name) => path.join(dir, name))
    .filter((file) => file.endsWith(".json") || file.endsWith(".tmp"));
}

function clock(...times: string[]): () => Date {
  let index = 0;
  return () => new Date(times[Math.min(index++, times.length - 1)] ?? 0);
}

const key = { tool: "tool-a", request: { id: "x" } };

describe("createRunCache", () => {
  test.concurrent("returns an immutable entry without a request", async () => {
    const cache = createRunCache({
      root: await tempRoot(),
      now: clock("2026-11-30T10:00:00.000Z"),
    });
    const etags: (string | null)[] = [];
    const fetch = (etag: string | null): Promise<RunCacheFetchResult> => {
      etags.push(etag);
      return Promise.resolve({
        status: "ok",
        body: "frozen",
        etag: '"e"',
        immutable: true,
      });
    };

    const first = await cache.read(key, fetch);
    const second = await cache.read(key, fetch);

    expect(first).toEqual({
      body: "frozen",
      source: "fetched",
      fetchedAt: "2026-11-30T10:00:00.000Z",
    });
    expect(second).toEqual({
      body: "frozen",
      source: "cache",
      fetchedAt: "2026-11-30T10:00:00.000Z",
    });
    expect(etags).toEqual([null]);
  });

  test.concurrent(
    "revalidates a mutable entry with its etag and keeps the body on 304",
    async () => {
      const cache = createRunCache({
        root: await tempRoot(),
        now: clock("2026-11-30T10:00:00.000Z", "2026-11-30T11:00:00.000Z"),
      });
      const etags: (string | null)[] = [];

      const first = await cache.read(key, (etag) => {
        etags.push(etag);
        return Promise.resolve({
          status: "ok",
          body: "v1",
          etag: '"v1"',
          immutable: false,
        });
      });
      const second = await cache.read(key, (etag) => {
        etags.push(etag);
        return Promise.resolve({ status: "unchanged" });
      });
      const third = await cache.read(key, (etag) => {
        etags.push(etag);
        return Promise.resolve({
          status: "ok",
          body: "v2",
          etag: '"v2"',
          immutable: false,
        });
      });

      expect(first.source).toBe("fetched");
      expect(second).toEqual({
        body: "v1",
        source: "revalidated",
        fetchedAt: "2026-11-30T10:00:00.000Z",
      });
      expect(third).toEqual({
        body: "v2",
        source: "fetched",
        fetchedAt: "2026-11-30T11:00:00.000Z",
      });
      expect(etags).toEqual([null, '"v1"', '"v1"']);
    },
  );

  test.concurrent(
    "falls back to the cached copy as stale on a network error",
    async () => {
      const cache = createRunCache({
        root: await tempRoot(),
        now: clock("2026-11-30T10:00:00.000Z"),
      });
      await cache.read(key, () =>
        Promise.resolve({
          status: "ok",
          body: "v1",
          etag: null,
          immutable: false,
        }),
      );

      const read = await cache.read(key, () =>
        Promise.reject(new Error("connection lost")),
      );

      expect(read).toEqual({
        body: "v1",
        source: "stale",
        fetchedAt: "2026-11-30T10:00:00.000Z",
      });
    },
  );

  test.concurrent(
    "rethrows a network error without a cached copy",
    async () => {
      const cache = createRunCache({ root: await tempRoot() });

      await expect(
        cache.read(key, () => Promise.reject(new Error("connection lost"))),
      ).rejects.toThrow("connection lost");
    },
  );

  test.concurrent("rethrows a refusal even with a cached copy", async () => {
    const cache = createRunCache({ root: await tempRoot() });
    await cache.read(key, () =>
      Promise.resolve({
        status: "ok",
        body: "v1",
        etag: null,
        immutable: false,
      }),
    );

    await expect(
      cache.read(key, () =>
        Promise.reject(new RunCacheRefusal("lease expired")),
      ),
    ).rejects.toThrow("lease expired");
  });

  test.concurrent(
    "keys by canonical request regardless of key order or undefined values",
    async () => {
      const root = await tempRoot();
      const cache = createRunCache({ root });
      await cache.read(
        { tool: "tool-a", request: { b: 2, a: 1, c: undefined } },
        () =>
          Promise.resolve({
            status: "ok",
            body: "x",
            etag: null,
            immutable: true,
          }),
      );

      const read = await cache.read(
        { tool: "tool-a", request: { a: 1, b: 2 } },
        () => Promise.reject(new Error("should not fetch")),
      );

      expect(read.source).toBe("cache");
      expect(canonicalJson({ b: 2, a: { d: 1, c: undefined } })).toBe(
        '{"a":{"d":1},"b":2}',
      );
      const files = await cacheFiles(root);
      expect(files).toHaveLength(1);
      expect(
        path.relative(path.join(root, RUN_CACHE_RELATIVE_DIR), files[0] ?? ""),
      ).toMatch(/^tool-a\/[0-9a-f]{64}\.json$/);
    },
  );

  test.concurrent(
    "concurrent writes leave one whole entry and no temp files",
    async () => {
      const root = await tempRoot();
      const cache = createRunCache({ root });
      const bodies = Array.from({ length: 20 }, (_, index) =>
        String(index).repeat(10_000),
      );

      await Promise.all(
        bodies.map((body) =>
          cache.read(key, () =>
            Promise.resolve({
              status: "ok",
              body,
              etag: null,
              immutable: false,
            }),
          ),
        ),
      );

      const files = await cacheFiles(root);
      expect(files).toHaveLength(1);
      const stored = JSON.parse(await readFile(files[0] ?? "", "utf8")) as {
        body: string;
      };
      expect(bodies).toContain(stored.body);
    },
  );

  test.concurrent("evicts the oldest entries past the cap", async () => {
    const root = await tempRoot();
    const cache = createRunCache({ root, maxBytes: 2_500 });
    const write = (id: string): Promise<unknown> =>
      cache.read({ tool: "tool-a", request: { id } }, () =>
        Promise.resolve({
          status: "ok",
          body: "x".repeat(1_000),
          etag: null,
          immutable: true,
        }),
      );

    await write("old");
    await write("middle");
    await ageEntry(root, { id: "old" }, 1_000);
    await ageEntry(root, { id: "middle" }, 2_000);
    await write("new");

    const refetched: string[] = [];
    for (const id of ["old", "middle", "new"]) {
      await cache
        .read({ tool: "tool-a", request: { id } }, () => {
          refetched.push(id);
          return Promise.reject(new Error("offline"));
        })
        .catch(() => undefined);
    }
    expect(refetched).toEqual(["old"]);
  });
});

async function ageEntry(
  root: string,
  request: Record<string, unknown>,
  epochSeconds: number,
): Promise<void> {
  const hash = createHash("sha256")
    .update(canonicalJson(request))
    .digest("hex");
  const file = path.join(
    root,
    RUN_CACHE_RELATIVE_DIR,
    "tool-a",
    `${hash}.json`,
  );
  await utimes(file, epochSeconds, epochSeconds);
}

describe("freshnessLine", () => {
  test("says how fresh each source is", () => {
    const fetchedAt = "2026-11-30T10:00:00.000Z";
    expect(freshnessLine({ body: "", source: "fetched", fetchedAt })).toBe(
      `Fetched ${fetchedAt}`,
    );
    expect(freshnessLine({ body: "", source: "revalidated", fetchedAt })).toBe(
      `Unchanged since ${fetchedAt}`,
    );
    expect(freshnessLine({ body: "", source: "cache", fetchedAt })).toBe(
      `Unchanged since ${fetchedAt}`,
    );
    expect(freshnessLine({ body: "", source: "stale", fetchedAt })).toBe(
      `May be stale: fetched ${fetchedAt}, the API could not be reached`,
    );
  });
});
