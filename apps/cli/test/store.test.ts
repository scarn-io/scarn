import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { createScarnClient } from "@scarn/sdk/client";
import { createStoreCommand } from "../src/commands/store";
import type { CliError } from "../src/lib/cli-error";
import {
  formatStoreBytes,
  formatStoreSummary,
  formatStoreUsage,
} from "../src/lib/store-format";
import { fakeIo, rejection, runAction } from "./action-harness";

setDefaultTimeout(15_000);

const PROJECT_ID = "0196a000-0000-7000-8000-000000000001";
const BASE = `/api/projects/${PROJECT_ID}/store`;

type Sent = { method: string; path: string; query: string; body: unknown };
type Reply = { status?: number; body: unknown };

const entry = (key: string, overrides: Record<string, unknown> = {}) => ({
  namespace: "cache",
  key,
  value: { n: 1 },
  version: 3,
  sizeBytes: 7,
  expiresAt: null,
  updatedAt: "2026-12-01T00:00:00.000Z",
  updatedByUserId: null,
  updatedByTaskRunId: null,
  ...overrides,
});

const usage = (maxEntries: number | null = 10_000) => ({
  entries: 12,
  bytes: 3482,
  limits: {
    maxEntries,
    maxStorageBytes: maxEntries === null ? null : 1024 ** 3,
  },
});

function setup(
  replies: (sent: Sent) => Reply,
  io: { stdin?: string; files?: Record<string, string> } = {},
) {
  const sent: Sent[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const text = await request.text();
    const call: Sent = {
      method: request.method,
      path: url.pathname,
      query: url.search,
      body: text === "" ? undefined : (JSON.parse(text) as unknown),
    };
    sent.push(call);
    const reply = replies(call);
    return Response.json(reply.body, { status: reply.status ?? 200 });
  };
  const client = createScarnClient("http://scarn.test", { fetch });
  const command = createStoreCommand({
    connect: () =>
      Promise.resolve({ store: client.projectStore, projectId: PROJECT_ID }),
    input: fakeIo(io).body,
  });
  return {
    sent,
    run: (args: readonly string[]) => runAction(command, ["store", ...args]),
  };
}

const problem = (status: number, extra: Record<string, unknown>) => ({
  status,
  body: { type: "about:blank", title: "Refused", status, ...extra },
});

describe("scarn store list", () => {
  test("without a namespace lists namespaces and ends with the usage summary", async () => {
    const { sent, run } = setup(({ path }) =>
      path.endsWith("/namespaces")
        ? { body: [{ namespace: "cache", entries: 12, bytes: 3482 }] }
        : { body: usage() },
    );

    const stdout = await run(["list"]);

    expect(sent.map((call) => call.path)).toEqual([
      `${BASE}/namespaces`,
      `${BASE}/usage`,
    ]);
    expect(stdout).toContain("NAMESPACE  ENTRIES  SIZE");
    expect(stdout).toContain("cache      12       3.4 KiB");
    expect(stdout.trimEnd().split("\n").at(-1)).toBe(
      "12 entries, 3.4 KiB · limit 10,000 entries (0.1%) · storage limit 1 GiB",
    );
  });

  test("with a namespace passes prefix, after and limit, and hints at the next page", async () => {
    const { sent, run } = setup(({ path }) =>
      path === BASE
        ? { body: { items: [entry("a/1"), entry("a/2")], nextAfter: "a/2" } }
        : { body: usage(null) },
    );

    const stdout = await run([
      "list",
      "cache",
      "--prefix",
      "a/",
      "--after",
      "a/0",
      "--limit",
      "2",
    ]);

    expect(new URLSearchParams(sent[0]?.query)).toEqual(
      new URLSearchParams({
        namespace: "cache",
        prefix: "a/",
        after: "a/0",
        limit: "2",
      }),
    );
    expect(stdout).toContain("KEY  VERSION  SIZE  UPDATED");
    expect(stdout).toContain(
      "a/1  3        7 B   2026-12-01T00:00:00.000Z  never",
    );
    expect(stdout).toContain(
      '→ scarn store list cache --prefix "a/" --after "a/2"',
    );
    expect(stdout).toContain(
      "entry limit (no limit) · storage limit (no limit)",
    );
  });

  test("--all follows nextAfter until the last page", async () => {
    const { sent, run } = setup(({ path, query }) => {
      if (path !== BASE) return { body: usage() };
      return new URLSearchParams(query).get("after") === "k1"
        ? { body: { items: [entry("k2")], nextAfter: null } }
        : { body: { items: [entry("k1")], nextAfter: "k1" } };
    });

    const stdout = await run(["list", "cache", "--all", "--json"]);

    expect(sent).toHaveLength(2);
    const page = JSON.parse(stdout) as { items: { key: string }[] };
    expect(page.items.map((item) => item.key)).toEqual(["k1", "k2"]);
  });

  test("paging flags without a namespace are invalid_usage", async () => {
    const { sent, run } = setup(() => ({ body: [] }));

    const error = await rejection(run(["list", "--prefix", "a"]));

    expect((error as CliError).code).toBe("invalid_usage");
    expect(sent).toEqual([]);
  });
});

describe("scarn store get", () => {
  test("sends a key containing / as one percent-encoded segment", async () => {
    const { sent, run } = setup(() => ({ body: entry("repo/acme/app") }));

    const stdout = await run(["get", "cache", "repo/acme/app"]);

    expect(sent[0]?.path).toBe(`${BASE}/cache/repo%2Facme%2Fapp`);
    expect(JSON.parse(stdout)).toEqual({ n: 1 });
  });

  test("--json prints the whole entry, version included", async () => {
    const { run } = setup(() => ({ body: entry("k") }));

    const stdout = await run(["get", "cache", "k", "--json"]);

    expect((JSON.parse(stdout) as { version: number }).version).toBe(3);
  });

  test("a missing entry is store_entry_not_found", async () => {
    const { run } = setup(() =>
      problem(404, {
        code: "STORE_ENTRY_NOT_FOUND",
        detail: "No entry cache/k.",
      }),
    );

    const error = await rejection(run(["get", "cache", "k"]));

    expect((error as CliError).code).toBe("store_entry_not_found");
    expect(error.message).toBe("Could not get cache/k: No entry cache/k.");
  });
});

describe("scarn store set", () => {
  test("sends the argument's JSON with --if-version and --ttl", async () => {
    const { sent, run } = setup(() => ({
      body: entry("a/b", { version: 4, expiresAt: "2026-12-21T00:00:00.000Z" }),
    }));

    const stdout = await run([
      "set",
      "cache",
      "a/b",
      '{"n":2}',
      "--if-version",
      "3",
      "--ttl",
      "3600",
    ]);

    expect(sent[0]).toMatchObject({
      method: "PUT",
      path: `${BASE}/cache/a%2Fb`,
      body: { value: { n: 2 }, ifVersion: 3, ttlSeconds: 3600 },
    });
    expect(stdout).toBe(
      "Set cache/a/b (version 4, 7 B, expires 2026-12-21T00:00:00.000Z).\n",
    );
  });

  test("reads the value from stdin when it is omitted", async () => {
    const { sent, run } = setup(() => ({ body: entry("k") }), {
      stdin: '"hello"\n',
    });

    await run(["set", "cache", "k"]);
    await run(["set", "cache", "k", "-"]);

    expect(sent.map((call) => call.body)).toEqual([
      { value: "hello" },
      { value: "hello" },
    ]);
  });

  test("invalid JSON is invalid_usage without calling the API", async () => {
    const { sent, run } = setup(() => ({ body: entry("k") }));

    const error = await rejection(run(["set", "cache", "k", "{nope"]));

    expect((error as CliError).code).toBe("invalid_usage");
    expect(sent).toEqual([]);
  });

  test("a full project prints current and limit", async () => {
    const { run } = setup(() =>
      problem(409, {
        code: "STORE_PROJECT_FULL",
        detail: "The project's store is full.",
        failures: [{ key: "k", code: "STORE_PROJECT_FULL" }],
        meta: { current: 10_000, limit: 10_000 },
      }),
    );

    const error = await rejection(run(["set", "cache", "k", "1"]));

    expect((error as CliError).code).toBe("store_write_refused");
    expect(error.message).toBe(
      [
        "Could not set cache/k: The project's store is full.",
        "  k: STORE_PROJECT_FULL",
        "  current 10,000 entries / limit 10,000 entries",
      ].join("\n"),
    );
  });

  test("an exceeded storage limit prints bytes", async () => {
    const { run } = setup(() =>
      problem(402, {
        code: "USAGE_LIMIT_EXCEEDED_STORAGE",
        detail: "Storage limit reached.",
        meta: { current: 1024 ** 3, limit: 1024 ** 3 },
      }),
    );

    const error = await rejection(run(["set", "cache", "k", "1"]));

    expect(error.message).toContain("  current 1 GiB / limit 1 GiB");
  });
});

describe("scarn store rm", () => {
  test("deletes the encoded key with --if-version", async () => {
    const { sent, run } = setup(() => ({
      body: {
        written: [],
        deleted: ["a/b"],
        delta: { entries: -1, bytes: -7 },
      },
    }));

    const stdout = await run(["rm", "cache", "a/b", "--if-version", "2"]);

    expect(sent[0]).toMatchObject({
      method: "DELETE",
      path: `${BASE}/cache/a%2Fb`,
      query: "?ifVersion=2",
    });
    expect(stdout).toBe("Deleted cache/a/b.\n");
  });

  test("says so when the key did not exist", async () => {
    const { run } = setup(() => ({
      body: { written: [], deleted: [], delta: { entries: 0, bytes: 0 } },
    }));

    expect(await run(["rm", "cache", "k"])).toBe(
      "cache/k did not exist; nothing deleted.\n",
    );
  });
});

describe("scarn store apply", () => {
  const document = {
    set: { a: { value: 1 }, b: { value: 2, ifVersion: 0 } },
    delete: { c: {} },
  };

  test("posts the file's document and summarises the result", async () => {
    const { sent, run } = setup(
      () => ({
        body: {
          written: [entry("a"), entry("b")],
          deleted: ["c"],
          delta: { entries: 1, bytes: 14 },
        },
      }),
      { files: { "writes.json": JSON.stringify(document) } },
    );

    const stdout = await run(["apply", "cache", "writes.json"]);

    expect(sent[0]).toMatchObject({
      method: "POST",
      path: `${BASE}/cache/writes`,
      body: document,
    });
    expect(stdout).toBe(
      "Applied to cache: set 2 (a, b), deleted 1 (c) · +1 entries, +14 B.\n",
    );
  });

  test("reads stdin when no file is given", async () => {
    const { sent, run } = setup(
      () => ({
        body: {
          written: [],
          deleted: ["c"],
          delta: { entries: -1, bytes: -3 },
        },
      }),
      { stdin: JSON.stringify({ delete: { c: {} } }) },
    );

    await run(["apply", "cache"]);

    expect(sent[0]?.body).toEqual({ delete: { c: {} } });
  });

  test("a document with other fields is invalid_usage", async () => {
    const { sent, run } = setup(() => ({ body: {} }), {
      stdin: JSON.stringify({ sets: {} }),
    });

    const error = await rejection(run(["apply", "cache", "-"]));

    expect((error as CliError).code).toBe("invalid_usage");
    expect(sent).toEqual([]);
  });

  test("a refusal lists every failing key with its code", async () => {
    const { run } = setup(
      () =>
        problem(422, {
          code: "STORE_WRITES_REFUSED",
          detail: "2 writes were refused; nothing was written.",
          failures: [
            { key: "a", code: "STORE_VERSION_CONFLICT" },
            { key: "b", code: "STORE_VALUE_TOO_LARGE" },
          ],
        }),
      { stdin: JSON.stringify(document) },
    );

    const error = await rejection(run(["apply", "cache"]));

    expect((error as CliError).code).toBe("store_write_refused");
    expect(error.message).toBe(
      [
        "Could not apply writes to cache: 2 writes were refused; nothing was written.",
        "  a: STORE_VERSION_CONFLICT",
        "  b: STORE_VALUE_TOO_LARGE",
      ].join("\n"),
    );
  });
});

describe("scarn store usage", () => {
  test("prints current / limit (pct)", async () => {
    const { run } = setup(() => ({ body: usage() }));

    const stdout = await run(["usage"]);

    expect(stdout).toContain("Entries:  12 / 10,000 (0.1%)");
    expect(stdout).toContain("Storage:  3.4 KiB / 1 GiB (<0.1%)");
  });

  test("prints (no limit) when the plan has none", async () => {
    const { run } = setup(() => ({ body: usage(null) }));

    const stdout = await run(["usage"]);

    expect(stdout).toContain("Entries:  12 (no limit)");
    expect(stdout).toContain("Storage:  3.4 KiB (no limit)");
  });
});

describe("store formatting", () => {
  test("formats bytes in binary units", () => {
    expect(formatStoreBytes(512)).toBe("512 B");
    expect(formatStoreBytes(1536)).toBe("1.5 KiB");
    expect(formatStoreBytes(1024 ** 3)).toBe("1 GiB");
  });

  test("the summary names both limits", () => {
    expect(formatStoreSummary({ ...usage(), entries: 1 })).toBe(
      "1 entry, 3.4 KiB · limit 10,000 entries (<0.1%) · storage limit 1 GiB",
    );
    expect(formatStoreUsage(usage(null))).toHaveLength(2);
  });
});
