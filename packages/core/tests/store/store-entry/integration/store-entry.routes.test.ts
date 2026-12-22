import { beforeAll, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { PLAN_LIMITS_CONFIG } from "@/billing/plan/domain/plan-limits";
import type { PlanId } from "@/billing/plan/contracts/plan-contracts";
import { currentBillingPeriod } from "@/billing/usage-meter/domain/billing-period";
import { UsageMeter } from "@/billing/usage-meter/domain/usage-meter-entity";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { projectMemberships, projectStoreEntries } from "@/lib/db/schema";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import {
  createStoreTestHarness,
  movableClock,
  uniqueNamespace,
} from "./store-test-support";

const FREE_STORAGE_CAP = PLAN_LIMITS_CONFIG.free.maxStorageBytes;
const FREE_ENTRY_CAP = PLAN_LIMITS_CONFIG.free.maxStoreEntriesPerProject;

type Headers = { authorization: string };

/**
 * The project store's HTTP routes, called as a person: one-key reads and
 * writes, listing, `apply`, usage, and how refusals reach the response.
 * Not concurrent: the usage tests seed one shared clock's billing period.
 */
describe("project store routes", () => {
  const { clock } = movableClock(new Date("2032-05-01T00:00:00.000Z"));
  const { appContext, app: api, apiClient } = createStoreTestHarness(clock);
  const period = currentBillingPeriod(clock.now());

  const baseUrl = "http://localhost/api";
  const app = appContext;

  let projectId: UuidV7;
  let owner: Headers;

  const newOwnerProject = async (
    label: string,
    planId?: PlanId,
    storageBytes = 0,
  ): Promise<{ projectId: UuidV7; headers: Headers }> => {
    const user = await createTestUserAndSession({
      email: `store-routes-${label}-${crypto.randomUUID()}@example.com`,
    });
    const created = await apiClient.api.projects.post(
      {
        name: `Store routes ${label} ${crypto.randomUUID()}`,
        description: null,
        gitUrl: "https://github.com/example/store.git",
      },
      { headers: user.authHeaders },
    );
    if (!created.data) {
      throw new Error("Expected the project to be created");
    }
    const id = created.data.id;
    if (planId) {
      const project = await app.projectRepo.load(id);
      if (!project) {
        throw new Error("Expected the project to exist");
      }
      await app.usageMeterRepo.save(
        UsageMeter.rehydrate({
          orgId: project.orgId,
          period,
          planId,
          writes: 0,
          reads: 0,
          storageBytes,
          signalTokens: 0,
        }),
      );
    }
    return { projectId: id, headers: user.authHeaders };
  };

  const memberHeaders = async (role: string | null): Promise<Headers> => {
    const user = await createTestUserAndSession({
      email: `store-routes-member-${crypto.randomUUID()}@example.com`,
    });
    if (role) {
      await getDb()
        .insert(projectMemberships)
        .values({ projectId, userId: user.userId as UuidV7, role });
    }
    return user.authHeaders;
  };

  const entryUrl = (namespace: string, key: string, id = projectId) =>
    `${baseUrl}/projects/${id}/store/${encodeURIComponent(namespace)}/${encodeURIComponent(key)}`;

  const call = async (
    method: string,
    url: string,
    headers: Headers,
    body?: Record<string, unknown>,
  ): Promise<{ status: number; body: Record<string, unknown> }> => {
    const response = await api.handle(
      new Request(url, {
        method,
        headers: {
          ...headers,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
    const text = await response.text();
    return {
      status: response.status,
      body: text ? (JSON.parse(text) as Record<string, unknown>) : {},
    };
  };

  beforeAll(async () => {
    const setup = await newOwnerProject("main");
    projectId = setup.projectId;
    owner = setup.headers;
  });

  test("a key with '/', spaces and unicode round-trips through PUT, GET and DELETE", async () => {
    const ns = uniqueNamespace();
    const key = "reports/2032 05/naïve ✓";

    const put = await call("PUT", entryUrl(ns, key), owner, {
      value: { count: 1 },
    });
    expect(put.status).toBe(200);
    expect(put.body).toMatchObject({
      namespace: ns,
      key,
      value: { count: 1 },
      version: 1,
      expiresAt: null,
    });

    const got = await call("GET", entryUrl(ns, key), owner);
    expect(got.status).toBe(200);
    expect(got.body).toMatchObject({ key, value: { count: 1 }, version: 1 });

    const deleted = await call("DELETE", entryUrl(ns, key), owner);
    expect(deleted.status).toBe(200);
    expect(deleted.body).toMatchObject({
      deleted: [key],
      delta: { entries: -1 },
    });

    const missing = await call("GET", entryUrl(ns, key), owner);
    expect(missing.status).toBe(404);
    expect(missing.body).toMatchObject({ code: "STORE_ENTRY_NOT_FOUND" });
  });

  test("a key that isn't valid percent-encoding is refused with 422", async () => {
    const refused = await call(
      "GET",
      `${baseUrl}/projects/${projectId}/store/ns/%E0%A4%A`,
      owner,
    );
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({ code: "STORE_KEY_INVALID" });
  });

  test("ifVersion: create-only (0) and a stale version get 409 with failures", async () => {
    const ns = uniqueNamespace();
    const created = await call("PUT", entryUrl(ns, "cursor"), owner, {
      value: 1,
      ifVersion: 0,
    });
    expect(created.status).toBe(200);

    const again = await call("PUT", entryUrl(ns, "cursor"), owner, {
      value: 2,
      ifVersion: 0,
    });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({
      code: "STORE_VERSION_CONFLICT",
      failures: [{ key: "cursor", code: "STORE_VERSION_CONFLICT" }],
    });

    const updated = await call("PUT", entryUrl(ns, "cursor"), owner, {
      value: 2,
      ifVersion: 1,
    });
    expect(updated.body).toMatchObject({ value: 2, version: 2 });

    const staleDelete = await call(
      "DELETE",
      `${entryUrl(ns, "cursor")}?ifVersion=1`,
      owner,
    );
    expect(staleDelete.status).toBe(409);
    expect(staleDelete.body).toMatchObject({
      failures: [{ key: "cursor", code: "STORE_VERSION_CONFLICT" }],
    });

    const deleted = await call(
      "DELETE",
      `${entryUrl(ns, "cursor")}?ifVersion=2`,
      owner,
    );
    expect(deleted.status).toBe(200);
  });

  test("lists a namespace by prefix and pages with nextAfter", async () => {
    const ns = uniqueNamespace();
    const set = Object.fromEntries(
      ["a/1", "a/2", "a/3", "b/1"].map((key) => [key, { value: key }]),
    );
    expect(
      (
        await call(
          "POST",
          `${baseUrl}/projects/${projectId}/store/${ns}/writes`,
          owner,
          { set },
        )
      ).status,
    ).toBe(200);

    const list = apiClient.api.projects({ projectId }).store;
    const first = await list.get({
      headers: owner,
      query: { namespace: ns, prefix: "a/", limit: 2 },
    });
    expect(first.data?.items.map((item) => item.key)).toEqual(["a/1", "a/2"]);
    expect(first.data?.nextAfter).toBe("a/2");

    const second = await list.get({
      headers: owner,
      query: { namespace: ns, prefix: "a/", after: "a/2", limit: 2 },
    });
    expect(second.data?.items.map((item) => item.key)).toEqual(["a/3"]);
    expect(second.data?.nextAfter).toBeNull();

    const all = await list.get({ headers: owner, query: { namespace: ns } });
    expect(all.data?.items).toHaveLength(4);

    const namespaces = await list.namespaces.get({ headers: owner });
    expect(namespaces.data).toContainEqual({
      namespace: ns,
      entries: 4,
      bytes: 20,
    });
  });

  test("apply writes all or nothing and lists every refused key with 422", async () => {
    const ns = uniqueNamespace();
    const writes = `${baseUrl}/projects/${projectId}/store/${ns}/writes`;
    await call("PUT", entryUrl(ns, "keep"), owner, { value: "old" });

    const refused = await call("POST", writes, owner, {
      set: {
        keep: { value: "new" },
        big: { value: "x".repeat(70 * 1024) },
        token: { value: "ghp_abc" },
        stale: { value: 1, ifVersion: 3 },
      },
    });
    expect(refused.status).toBe(422);
    expect(refused.body["code"]).toBe("STORE_WRITES_REFUSED");
    expect(refused.body["failures"]).toEqual(
      expect.arrayContaining([
        { key: "big", code: "STORE_VALUE_TOO_LARGE" },
        { key: "token", code: "STORE_VALUE_LOOKS_LIKE_SECRET" },
      ]),
    );
    expect((await call("GET", entryUrl(ns, "keep"), owner)).body).toMatchObject(
      { value: "old", version: 1 },
    );

    const applied = await call("POST", writes, owner, {
      set: { keep: { value: "new", ifVersion: 1 }, fresh: { value: 1 } },
      delete: { gone: {} },
    });
    expect(applied.status).toBe(200);
    expect(applied.body).toMatchObject({
      written: [{ key: "fresh" }, { key: "keep", version: 2 }],
      deleted: ["gone"],
      delta: { entries: 1 },
    });
  });

  test("the usage path is not taken for a namespace", async () => {
    const ns = uniqueNamespace();
    await call("PUT", entryUrl(ns, "usage"), owner, { value: 1 });
    expect((await call("GET", entryUrl(ns, "usage"), owner)).body).toMatchObject(
      { key: "usage", value: 1 },
    );
    expect(
      (
        await call("GET", `${baseUrl}/projects/${projectId}/store/usage`, owner)
      ).body,
    ).toHaveProperty("limits");
  });

  test("usage reports live counts and the free plan's caps", async () => {
    const free = await newOwnerProject("usage-free", "free");
    const store = apiClient.api.projects({ projectId: free.projectId }).store;
    await call(
      "POST",
      `${baseUrl}/projects/${free.projectId}/store/usage-ns/writes`,
      free.headers,
      { set: { a: { value: "ab" }, b: { value: 1 } } },
    );
    const usage = await store.usage.get({ headers: free.headers });
    expect(usage.data).toEqual({
      entries: 2,
      bytes: 5,
      limits: { maxEntries: FREE_ENTRY_CAP, maxStorageBytes: FREE_STORAGE_CAP },
    });

    const unlimited = await newOwnerProject("usage-unlimited", "unlimited");
    expect(
      (
        await apiClient.api
          .projects({ projectId: unlimited.projectId })
          .store.usage.get({ headers: unlimited.headers })
      ).data,
    ).toEqual({
      entries: 0,
      bytes: 0,
      limits: { maxEntries: null, maxStorageBytes: null },
    });
  });

  test("a full project gets 409 STORE_PROJECT_FULL with current and limit", async () => {
    const full = await newOwnerProject("full", "free");
    await getDb().execute(sql`
      insert into ${projectStoreEntries}
        (id, project_id, namespace, key, value_json, version, size_bytes, created_at, updated_at)
      select gen_random_uuid(), ${full.projectId}, 'filler', 'k' || n, '1'::jsonb, 1, 1, now(), now()
      from generate_series(1, ${FREE_ENTRY_CAP}) as n
    `);
    const refused = await call(
      "PUT",
      entryUrl("more", "over", full.projectId),
      full.headers,
      { value: 1 },
    );
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({
      code: "STORE_PROJECT_FULL",
      meta: { current: FREE_ENTRY_CAP, limit: FREE_ENTRY_CAP },
    });
  });

  test("growing past the storage cap gets 402 with current and limit in bytes", async () => {
    const capped = await newOwnerProject(
      "storage",
      "free",
      FREE_STORAGE_CAP - 2,
    );
    const refused = await call(
      "POST",
      `${baseUrl}/projects/${capped.projectId}/store/ns/writes`,
      capped.headers,
      { set: { k: { value: "abc" } } },
    );
    expect(refused.status).toBe(402);
    expect(refused.body).toMatchObject({
      code: "USAGE_LIMIT_EXCEEDED_STORAGE",
      meta: {
        kind: "storage",
        current: FREE_STORAGE_CAP - 2,
        limit: FREE_STORAGE_CAP,
      },
    });
    expect(refused.body["meta"]).not.toHaveProperty("orgId");
  });

  test("a read member may read but gets 403 writing; an outsider may not read", async () => {
    const ns = uniqueNamespace();
    await call("PUT", entryUrl(ns, "k"), owner, { value: "v" });

    const reader = await memberHeaders("read");
    expect((await call("GET", entryUrl(ns, "k"), reader)).status).toBe(200);
    const write = await call("PUT", entryUrl(ns, "k"), reader, { value: 1 });
    expect(write.status).toBe(403);
    expect(
      (
        await call(
          "POST",
          `${baseUrl}/projects/${projectId}/store/${ns}/writes`,
          reader,
          { delete: { k: {} } },
        )
      ).status,
    ).toBe(403);

    const outsider = await memberHeaders(null);
    expect((await call("GET", entryUrl(ns, "k"), outsider)).status).toBe(403);
    expect(
      (
        await call(
          "GET",
          `${baseUrl}/projects/${projectId}/store/usage`,
          outsider,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await call(
          "GET",
          `${baseUrl}/projects/${projectId}/store?namespace=${ns}`,
          outsider,
        )
      ).status,
    ).toBe(403);
  });
});
