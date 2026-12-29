import { describe, expect, test } from "bun:test";
import { Features, StoreError } from "../src/steps";
import { createFakeStore } from "../src/testing";

async function failure(promise: Promise<unknown>): Promise<StoreError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof StoreError) return error;
    throw error;
  }
  throw new Error("expected the call to fail");
}

const features = [Features.store.write({ namespace: "digest" })] as const;

describe("createFakeStore", () => {
  test("set bumps the version and get reads it back", async () => {
    const store = createFakeStore(features);
    expect(await store.get("k")).toBeNull();
    expect((await store.set("k", "a")).version).toBe(1);
    expect((await store.set("k", "b")).version).toBe(2);
    expect(await store.get("k")).toMatchObject({ value: "b", version: 2 });
    await store.delete("k");
    expect(await store.get("k")).toBeNull();
    expect((await store.set("k", "c")).version).toBe(1);
  });

  test("ifVersion 0 means only if missing; any other number only if still at it", async () => {
    const store = createFakeStore(features);
    await store.set("k", 1, { ifVersion: 0 });
    const conflict = await failure(store.set("k", 2, { ifVersion: 0 }));
    expect(conflict.code).toBe("STORE_VERSION_CONFLICT");
    expect(conflict.failures).toEqual([
      { key: "k", code: "STORE_VERSION_CONFLICT" },
    ]);
    expect((await failure(store.set("k", 2, { ifVersion: 5 }))).code).toBe(
      "STORE_VERSION_CONFLICT",
    );
    expect((await store.set("k", 2, { ifVersion: 1 })).version).toBe(2);
    expect((await failure(store.delete("k", { ifVersion: 1 }))).code).toBe(
      "STORE_VERSION_CONFLICT",
    );
    await store.delete("k", { ifVersion: 2 });
    expect(store.entries()).toEqual([]);
  });

  test("an entry past its TTL reads as missing, and its version carries on", async () => {
    let now = new Date("2026-12-01T00:00:00Z");
    const store = createFakeStore(features, { now: () => now });
    const entry = await store.set("k", 1, { ttlSeconds: 60 });
    expect(entry.expiresAt).toBe("2026-12-01T00:01:00.000Z");
    now = new Date("2026-12-01T00:01:00Z");
    expect(await store.get("k")).toBeNull();
    expect((await store.list()).items).toEqual([]);
    expect((await store.set("k", 2, { ifVersion: 0 })).version).toBe(2);
  });

  test("apply writes everything or nothing", async () => {
    const store = createFakeStore(features);
    await store.set("a", 1);
    const error = await failure(
      store.apply({
        set: {
          b: { value: 2 },
          c: { value: "ghp_secret" },
          d: { value: "x".repeat(64 * 1024) },
        },
        delete: { a: {} },
      }),
    );
    expect(error.code).toBe("STORE_WRITES_REFUSED");
    expect(error.failures).toEqual([
      { key: "c", code: "STORE_VALUE_LOOKS_LIKE_SECRET" },
      { key: "d", code: "STORE_VALUE_TOO_LARGE" },
    ]);
    expect(store.entries().map((entry) => entry.key)).toEqual(["a"]);

    const result = await store.apply({
      set: { c: { value: 3 }, b: { value: 2 } },
      delete: { a: {} },
    });
    expect(result.written.map((entry) => entry.key)).toEqual(["b", "c"]);
    expect(result.deleted).toEqual(["a"]);
    expect(store.entries().map((entry) => entry.key)).toEqual(["b", "c"]);
  });

  test("refuses secret object keys, bad keys and TTLs, and a key in both set and delete", async () => {
    const store = createFakeStore(features);
    expect(
      (await failure(store.set("k", { nested: { AKIA123: true } }))).code,
    ).toBe("STORE_VALUE_LOOKS_LIKE_SECRET");
    expect((await failure(store.set("a\u0001", 1))).code).toBe(
      "STORE_KEY_INVALID",
    );
    expect((await failure(store.set("k", 1, { ttlSeconds: 59 }))).code).toBe(
      "STORE_TTL_INVALID",
    );
    expect(
      (
        await failure(
          store.apply({ set: { k: { value: 1 } }, delete: { k: {} } }),
        )
      ).failures,
    ).toEqual([{ key: "k", code: "STORE_DUPLICATE_KEY" }]);
  });

  test("refuses more than 100 writes", async () => {
    const store = createFakeStore(features);
    const set = Object.fromEntries(
      Array.from({ length: 101 }, (_, index) => [`k${String(index)}`, { value: index }]),
    );
    const error = await failure(store.apply({ set }));
    expect(error.code).toBe("STORE_TOO_MANY_WRITES");
    expect(error.limit).toBe(100);
    expect(store.entries()).toEqual([]);
  });

  test("lists live entries by prefix, page by page", async () => {
    const store = createFakeStore(features);
    await store.apply({
      set: { "a:1": { value: 1 }, "a:2": { value: 2 }, "a:3": { value: 3 }, b: { value: 4 } },
    });
    const first = await store.list({ prefix: "a:", limit: 2 });
    expect(first.items.map((item) => item.key)).toEqual(["a:1", "a:2"]);
    expect(first.nextAfter).toBe("a:2");
    const second = await store.list({ prefix: "a:", after: "a:2", limit: 2 });
    expect(second.items.map((item) => item.key)).toEqual(["a:3"]);
    expect(second.nextAfter).toBeNull();
  });

  test("enforces grants: read-only namespaces and ungranted ones", async () => {
    const store = createFakeStore(
      [
        Features.store.write({ namespace: "digest" }),
        Features.store.read({ namespace: "github.sync" }),
      ] as const,
      { entries: [{ namespace: "github.sync", key: "cursor", value: "c1" }] },
    );
    expect(await store.ns("github.sync").get("cursor")).toMatchObject({
      value: "c1",
      version: 1,
    });
    expect("set" in store.ns("github.sync")).toBe(false);
    const writer = store.ns("digest");
    await writer.set("seen", 1);
    expect(store.entries().map((entry) => [entry.namespace, entry.key])).toEqual([
      ["digest", "seen"],
      ["github.sync", "cursor"],
    ]);
    const missing = (() => {
      try {
        (store.ns as (name: string) => unknown)("other");
      } catch (error) {
        return error;
      }
      return undefined;
    })();
    expect(missing).toBeInstanceOf(StoreError);
    expect((missing as StoreError).code).toBe("STORE_GRANT_MISSING");
  });
});
