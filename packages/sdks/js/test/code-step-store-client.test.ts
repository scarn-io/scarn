import { GRANT } from "../src/brands";
import { describe, expect, test } from "bun:test";
import {
  STEP_BRIDGE_STORE_APPLY_PATH,
  STEP_BRIDGE_STORE_GET_PATH,
  STEP_BRIDGE_STORE_LIST_PATH,
  STEP_BRIDGE_TOKEN_ENV,
  STEP_BRIDGE_URL_ENV,
  stepBridgeStoreApplyRequestSchema,
} from "../src/contracts/step-bridge";
import {
  createCodeStepStoreClient,
  Features,
  isStepError,
  StoreError,
  type StoreBridgeFetch,
} from "../src/steps";

async function failure(promise: Promise<unknown>): Promise<StoreError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof StoreError) return error;
    throw error;
  }
  throw new Error("expected the call to fail");
}

const ENV = {
  [STEP_BRIDGE_URL_ENV]: "http://host.docker.internal:4555/",
  [STEP_BRIDGE_TOKEN_ENV]: "secret-token",
};

type Recorded = { url: string; init: RequestInit };

function fakeFetch(respond: () => Response): {
  fetch: StoreBridgeFetch;
  calls: Recorded[];
} {
  const calls: Recorded[] = [];
  return {
    calls,
    fetch: (url, init) => {
      calls.push({ url, init });
      return Promise.resolve(respond());
    },
  };
}

function sentBody(call: Recorded | undefined): unknown {
  if (typeof call?.init.body !== "string") {
    throw new Error("expected a JSON body");
  }
  return JSON.parse(call.init.body);
}

const json = (body: object, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const entry = {
  namespace: "digest",
  key: "seen",
  value: { count: 2 },
  version: 3,
  sizeBytes: 11,
  expiresAt: null,
  updatedAt: "2026-12-01T00:00:00.000Z",
  updatedByUserId: "u",
  updatedByTaskRunId: "r",
};

const writeGrants = [
  Features.store.write({ namespace: "digest" })[GRANT],
] as const;

describe("createCodeStepStoreClient", () => {
  test("get posts the namespace and key with the run's token", async () => {
    const { fetch, calls } = fakeFetch(() => json({ entry }));
    const store = createCodeStepStoreClient(writeGrants, { env: ENV, fetch });

    expect(await store.get("seen")).toEqual({
      value: { count: 2 },
      version: 3,
      expiresAt: null,
      updatedAt: "2026-12-01T00:00:00.000Z",
    });
    expect(calls[0]?.url).toBe(
      `http://host.docker.internal:4555${STEP_BRIDGE_STORE_GET_PATH}`,
    );
    expect(calls[0]?.init.method).toBe("POST");
    expect(
      (calls[0]?.init.headers as Record<string, string>)["authorization"],
    ).toBe("Bearer secret-token");
    expect(sentBody(calls[0])).toEqual({ namespace: "digest", key: "seen" });
  });

  test("get returns null for a missing key", async () => {
    const { fetch } = fakeFetch(() => json({ entry: null }));
    const store = createCodeStepStoreClient(writeGrants, { env: ENV, fetch });
    expect(await store.get("missing")).toBeNull();
  });

  test("list posts its options and returns the page", async () => {
    const { fetch, calls } = fakeFetch(() =>
      json({ items: [entry], nextAfter: "seen" }),
    );
    const store = createCodeStepStoreClient(writeGrants, { env: ENV, fetch });
    const page = await store.list({ prefix: "s", after: "a", limit: 1 });
    expect(page.nextAfter).toBe("seen");
    expect(page.items.map((item) => item.key)).toEqual(["seen"]);
    expect(calls[0]?.url.endsWith(STEP_BRIDGE_STORE_LIST_PATH)).toBe(true);
    expect(sentBody(calls[0])).toEqual({
      namespace: "digest",
      prefix: "s",
      after: "a",
      limit: 1,
    });
  });

  test("set and delete send an apply with one write", async () => {
    const { fetch, calls } = fakeFetch(() =>
      json({ written: [entry], deleted: [], delta: { entries: 0, bytes: 0 } }),
    );
    const store = createCodeStepStoreClient(writeGrants, { env: ENV, fetch });

    const written = await store.set("seen", { count: 2 }, {
      ifVersion: 2,
      ttlSeconds: 3600,
    });
    expect(written.version).toBe(3);
    await store.delete("old", { ifVersion: 0 });

    expect(calls.map((call) => call.url.endsWith(STEP_BRIDGE_STORE_APPLY_PATH)))
      .toEqual([true, true]);
    const setBody = sentBody(calls[0]);
    expect(setBody).toEqual({
      namespace: "digest",
      set: { seen: { value: { count: 2 }, ifVersion: 2, ttlSeconds: 3600 } },
    });
    expect(stepBridgeStoreApplyRequestSchema.safeParse(setBody).success).toBe(
      true,
    );
    expect(sentBody(calls[1])).toEqual({
      namespace: "digest",
      delete: { old: { ifVersion: 0 } },
    });
  });

  test("apply sends sets and deletes together", async () => {
    const { fetch, calls } = fakeFetch(() =>
      json({ written: [entry], deleted: ["old"], delta: { entries: 0, bytes: 0 } }),
    );
    const store = createCodeStepStoreClient(writeGrants, { env: ENV, fetch });
    const result = await store.apply({
      set: { seen: { value: { count: 2 } } },
      delete: { old: {} },
    });
    expect(result.deleted).toEqual(["old"]);
    expect(result.written[0]?.key).toBe("seen");
    expect(sentBody(calls[0])).toEqual({
      namespace: "digest",
      set: { seen: { value: { count: 2 } } },
      delete: { old: {} },
    });
  });

  test("a refused apply throws StoreError with the API's code and failures", async () => {
    const { fetch } = fakeFetch(() =>
      json(
        {
          error: "Nothing was written",
          code: "STORE_VERSION_CONFLICT",
          failures: [{ key: "seen", code: "STORE_VERSION_CONFLICT" }],
        },
        409,
      ),
    );
    const store = createCodeStepStoreClient(writeGrants, { env: ENV, fetch });
    const error = await failure(store.set("seen", 1, { ifVersion: 1 }));
    expect(isStepError(error)).toBe(true);
    expect(error.code).toBe("STORE_VERSION_CONFLICT");
    expect(error.failures).toEqual([
      { key: "seen", code: "STORE_VERSION_CONFLICT" },
    ]);
    expect(error.message).toContain("Nothing was written");
  });

  test("a usage refusal carries current and limit", async () => {
    const { fetch } = fakeFetch(() =>
      json(
        {
          error: "Storage limit reached",
          code: "USAGE_LIMIT_EXCEEDED_STORAGE",
          meta: { current: 1000, limit: 1000 },
        },
        402,
      ),
    );
    const store = createCodeStepStoreClient(writeGrants, { env: ENV, fetch });
    const error = await failure(store.set("seen", 1));
    expect(error.code).toBe("USAGE_LIMIT_EXCEEDED_STORAGE");
    expect(error.current).toBe(1000);
    expect(error.limit).toBe(1000);
    expect(error.failures).toEqual([]);
  });

  test("STORE_RUN_CALL_LIMIT carries limit", async () => {
    const { fetch } = fakeFetch(() =>
      json(
        { error: "Too many calls", code: "STORE_RUN_CALL_LIMIT", meta: { limit: 1000 } },
        429,
      ),
    );
    const store = createCodeStepStoreClient(writeGrants, { env: ENV, fetch });
    const error = await failure(store.get("seen"));
    expect(error.code).toBe("STORE_RUN_CALL_LIMIT");
    expect(error.limit).toBe(1000);
    expect(error.current).toBeUndefined();
  });

  test("an unreachable bridge or an uncoded error is STORE_UNAVAILABLE", async () => {
    const down = createCodeStepStoreClient(writeGrants, {
      env: ENV,
      fetch: () => Promise.reject(new Error("ECONNREFUSED")),
    });
    expect((await failure(down.get("k"))).code).toBe("STORE_UNAVAILABLE");

    const { fetch } = fakeFetch(() => new Response("nope", { status: 401 }));
    const rejected = createCodeStepStoreClient(writeGrants, { env: ENV, fetch });
    const error = await failure(rejected.get("k"));
    expect(error.code).toBe("STORE_UNAVAILABLE");
    expect(error.message).toContain("rejected this run's token");
  });

  test("without the bridge env, calls throw STORE_UNAVAILABLE without fetching", async () => {
    const { fetch, calls } = fakeFetch(() => json({ entry: null }));
    const store = createCodeStepStoreClient(writeGrants, { env: {}, fetch });
    const error = await failure(store.get("k"));
    expect(error.code).toBe("STORE_UNAVAILABLE");
    expect(error.message).toContain("createFakeStore");
    expect(calls).toHaveLength(0);
  });

  test("invalid arguments are refused before sending", async () => {
    const { fetch, calls } = fakeFetch(() => json({ entry: null }));
    const store = createCodeStepStoreClient(writeGrants, { env: ENV, fetch });
    expect((await failure(store.get(""))).code).toBe("STORE_INVALID_ARGUMENTS");
    expect((await failure(store.list({ limit: 500 }))).code).toBe(
      "STORE_INVALID_ARGUMENTS",
    );
    expect(calls).toHaveLength(0);
  });

  test("ns picks among several namespaces and refuses others", async () => {
    const { fetch, calls } = fakeFetch(() => json({ entry: null }));
    const store = createCodeStepStoreClient(
      [
        Features.store.write({ namespace: "digest" })[GRANT],
        Features.store.read({ namespace: "github.sync" })[GRANT],
      ],
      { env: ENV, fetch },
    );
    await store.ns("github.sync").get("cursor");
    expect(sentBody(calls[0])).toEqual({
      namespace: "github.sync",
      key: "cursor",
    });
    expect("set" in store.ns("github.sync")).toBe(false);
    expect("set" in store.ns("digest")).toBe(true);
    expect("get" in store).toBe(false);
    expect(() => (store.ns as (name: string) => unknown)("other")).toThrow(
      StoreError,
    );
  });
});
