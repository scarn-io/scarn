import { beforeAll, describe, expect } from "bun:test";
import type { AnyJsonValue } from "@/common/contracts/json";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { projects } from "@/lib/db/schema";
import { applyStoreWrites } from "@/store/store-entry/application/apply-store-writes";
import { getStoreEntry } from "@/store/store-entry/application/get-store-entry";
import { getStoreUsage } from "@/store/store-entry/application/get-store-usage";
import { listStoreEntries } from "@/store/store-entry/application/list-store-entries";
import type { StoreActor } from "@/store/store-entry/domain/store-actor";
import {
  STORE_VALUE_MAX_BYTES,
  StoreWritesRefusedError,
} from "@/store/store-entry/domain/store-entry";
import { concurrentTest, fixedTimeProvider } from "tests/utils";
import {
  createOwnerAndProject,
  createStoreTestHarness,
  uniqueNamespace,
  userActor,
  rejectionOf,
} from "./store-test-support";

const NOW = new Date("2026-12-20T12:00:00.000Z");

describe("store entries: get, list and apply", () => {
  const { appContext, apiClient, deps } = createStoreTestHarness(
    fixedTimeProvider(NOW),
  );
  let projectId: UuidV7;
  let owner: StoreActor;

  beforeAll(async () => {
    const setup = await createOwnerAndProject(apiClient, "apply");
    projectId = setup.projectId;
    owner = userActor(appContext, setup.ownerId);
  });

  const set = (
    namespace: string,
    key: string,
    value: AnyJsonValue,
    options: { ifVersion?: number; ttlSeconds?: number } = {},
  ) =>
    applyStoreWrites(
      owner,
      {
        projectId,
        namespace,
        set: { [key]: { value, ...options } },
      },
      deps,
    );

  const get = (namespace: string, key: string) =>
    getStoreEntry(owner, { projectId, namespace, key }, deps);

  concurrentTest(
    "a set reads back with its version, size and writer",
    async () => {
      const namespace = uniqueNamespace();
      const applied = await set(namespace, "last-sent", { at: "2026-12-01" });

      expect(applied.delta.entries).toBe(1);
      expect(applied.delta.bytes).toBe(19);
      const entry = await get(namespace, "last-sent");
      expect(entry).toMatchObject({
        namespace,
        key: "last-sent",
        value: { at: "2026-12-01" },
        version: 1,
        sizeBytes: 19,
        expiresAt: null,
        updatedByTaskRunId: null,
      });
      expect(entry?.updatedByUserId).toBeString();

      await set(namespace, "last-sent", "later");
      expect(await get(namespace, "last-sent")).toMatchObject({
        value: "later",
        version: 2,
      });
      expect(await get(namespace, "missing")).toBeNull();
    },
  );

  concurrentTest(
    "ifVersion 0 creates only, and N writes only at version N",
    async () => {
      const namespace = uniqueNamespace();
      await set(namespace, "cursor", 1, { ifVersion: 0 });

      expect(
        await rejectionOf(set(namespace, "cursor", 2, { ifVersion: 0 })),
      ).toMatchObject({
        code: "STORE_VERSION_CONFLICT",
        status: 409,
        meta: { refusals: [{ key: "cursor", code: "STORE_VERSION_CONFLICT" }] },
      });
      expect(
        await rejectionOf(set(namespace, "cursor", 2, { ifVersion: 7 })),
      ).toMatchObject({
        code: "STORE_VERSION_CONFLICT",
      });
      await set(namespace, "cursor", 2, { ifVersion: 1 });
      expect(await get(namespace, "cursor")).toMatchObject({
        value: 2,
        version: 2,
      });

      expect(
        await rejectionOf(
          applyStoreWrites(
            owner,
            { projectId, namespace, delete: { cursor: { ifVersion: 1 } } },
            deps,
          ),
        ),
      ).toMatchObject({ code: "STORE_VERSION_CONFLICT" });
      await applyStoreWrites(
        owner,
        { projectId, namespace, delete: { cursor: { ifVersion: 2 } } },
        deps,
      );
      expect(await get(namespace, "cursor")).toBeNull();
    },
  );

  concurrentTest(
    "one refused write leaves every key unchanged and names each failing key",
    async () => {
      const namespace = uniqueNamespace();
      await set(namespace, "a", "a1");
      await set(namespace, "b", "b1");

      const attempt = applyStoreWrites(
        owner,
        {
          projectId,
          namespace,
          set: {
            a: { value: "a2" },
            b: { value: "b2", ifVersion: 5 },
            big: { value: "x".repeat(STORE_VALUE_MAX_BYTES) },
            token: { value: { nested: ["ok", "ghp_abc"] } },
            new: { value: "n" },
          },
          delete: { gone: {} },
        },
        deps,
      );

      const error = await rejectionOf(attempt);
      expect(error).toBeInstanceOf(StoreWritesRefusedError);
      expect(error.code).toBe("STORE_WRITES_REFUSED");
      expect(
        [...(error as StoreWritesRefusedError).refusals].sort((x, y) =>
          x.key.localeCompare(y.key),
        ),
      ).toEqual([
        { key: "b", code: "STORE_VERSION_CONFLICT" },
        { key: "big", code: "STORE_VALUE_TOO_LARGE" },
        { key: "token", code: "STORE_VALUE_LOOKS_LIKE_SECRET" },
      ]);
      expect(await get(namespace, "a")).toMatchObject({
        value: "a1",
        version: 1,
      });
      expect(await get(namespace, "b")).toMatchObject({
        value: "b1",
        version: 1,
      });
      expect(await get(namespace, "new")).toBeNull();
    },
  );

  concurrentTest("applies sets and deletes together", async () => {
    const namespace = uniqueNamespace();
    await set(namespace, "pending:1", true);

    const applied = await applyStoreWrites(
      owner,
      {
        projectId,
        namespace,
        set: { "done:1": { value: 1 }, "done:2": { value: 2 } },
        delete: { "pending:1": { ifVersion: 1 } },
      },
      deps,
    );

    expect(applied.written.map((entry) => entry.key)).toEqual([
      "done:1",
      "done:2",
    ]);
    expect(applied.deleted).toEqual(["pending:1"]);
    expect(applied.delta).toEqual({ entries: 1, bytes: 2 - 4 });
  });

  concurrentTest("refuses the same key in set and delete", async () => {
    const namespace = uniqueNamespace();
    expect(
      await rejectionOf(
        applyStoreWrites(
          owner,
          {
            projectId,
            namespace,
            set: { k: { value: 1 }, other: { value: 2 } },
            delete: { k: {} },
          },
          deps,
        ),
      ),
    ).toMatchObject({
      code: "STORE_DUPLICATE_KEY",
      meta: { refusals: [{ key: "k", code: "STORE_DUPLICATE_KEY" }] },
    });
    expect(await get(namespace, "other")).toBeNull();
  });

  concurrentTest(
    "refuses more than 100 writes and a bad namespace or TTL",
    async () => {
      const namespace = uniqueNamespace();
      const tooMany = Object.fromEntries(
        Array.from({ length: 101 }, (_, index) => [
          `k${String(index)}`,
          { value: index },
        ]),
      );
      expect(
        await rejectionOf(
          applyStoreWrites(owner, { projectId, namespace, set: tooMany }, deps),
        ),
      ).toMatchObject({ code: "STORE_TOO_MANY_WRITES" });
      expect(await rejectionOf(set("Bad Namespace", "k", 1))).toMatchObject({
        code: "STORE_NAMESPACE_INVALID",
      });
      expect(
        await rejectionOf(set(namespace, "k", 1, { ttlSeconds: 30 })),
      ).toMatchObject({
        code: "STORE_TTL_INVALID",
      });
    },
  );

  concurrentTest(
    "lists live entries by prefix, a page at a time, in key order",
    async () => {
      const namespace = uniqueNamespace();
      await applyStoreWrites(
        owner,
        {
          projectId,
          namespace,
          set: {
            "done:3": { value: 3 },
            "done:1": { value: 1 },
            "done:2": { value: 2 },
            done_x: { value: "underscore is literal" },
            other: { value: 0 },
          },
        },
        deps,
      );

      const first = await listStoreEntries(
        owner,
        { projectId, namespace, prefix: "done:", limit: 2 },
        deps,
      );
      expect(first.items.map((entry) => entry.key)).toEqual([
        "done:1",
        "done:2",
      ]);
      expect(first.nextAfter).toBe("done:2");
      const second = await listStoreEntries(
        owner,
        { projectId, namespace, prefix: "done:", limit: 2, after: "done:2" },
        deps,
      );
      expect(second.items.map((entry) => entry.key)).toEqual(["done:3"]);
      expect(second.nextAfter).toBeNull();
    },
  );

  concurrentTest(
    "two overlapping batches both finish without deadlocking",
    async () => {
      const namespace = uniqueNamespace();
      const keys = Array.from(
        { length: 20 },
        (_, index) => `k${String(index).padStart(2, "0")}`,
      );
      const batch = (order: string[], value: string) =>
        applyStoreWrites(
          owner,
          {
            projectId,
            namespace,
            set: Object.fromEntries(
              order.map((key) => [key, { value, ifVersion: 0 }]),
            ),
          },
          deps,
        );

      const results = await Promise.allSettled([
        batch(keys, "forward"),
        batch([...keys].reverse(), "backward"),
        batch(keys, "again"),
      ]);

      const fulfilled = results.filter(
        (result) => result.status === "fulfilled",
      );
      expect(fulfilled).toHaveLength(1);
      for (const result of results) {
        if (result.status === "rejected") {
          expect(result.reason).toMatchObject({
            code: "STORE_VERSION_CONFLICT",
          });
        }
      }
      const page = await listStoreEntries(
        owner,
        { projectId, namespace },
        deps,
      );
      expect(new Set(page.items.map((entry) => entry.value)).size).toBe(1);
      expect(page.items).toHaveLength(20);
    },
  );

  concurrentTest("overlapping unconditional batches serialize", async () => {
    const namespace = uniqueNamespace();
    const keys = ["a", "b", "c", "d"];
    await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        applyStoreWrites(
          owner,
          {
            projectId,
            namespace,
            set: Object.fromEntries(
              (index % 2 === 0 ? keys : [...keys].reverse()).map((key) => [
                key,
                { value: index },
              ]),
            ),
          },
          deps,
        ),
      ),
    );
    for (const key of keys) {
      expect((await get(namespace, key))?.version).toBe(6);
    }
  });

  concurrentTest(
    "usage counts the project's live entries and bytes",
    async () => {
      const setup = await createOwnerAndProject(apiClient, "usage");
      const actor = userActor(appContext, setup.ownerId);
      await applyStoreWrites(
        actor,
        {
          projectId: setup.projectId,
          namespace: "a",
          set: { one: { value: 1 }, two: { value: "22" } },
        },
        deps,
      );
      await applyStoreWrites(
        actor,
        {
          projectId: setup.projectId,
          namespace: "b",
          set: { three: { value: [3] } },
        },
        deps,
      );
      expect(
        await getStoreUsage(actor, { projectId: setup.projectId }, deps),
      ).toMatchObject({ entries: 3, bytes: 1 + 4 + 3 });
    },
  );

  concurrentTest("deleting the project deletes its entries", async () => {
    const setup = await createOwnerAndProject(apiClient, "cascade");
    const actor = userActor(appContext, setup.ownerId);
    await applyStoreWrites(
      actor,
      { projectId: setup.projectId, namespace: "a", set: { k: { value: 1 } } },
      deps,
    );
    await getDb().delete(projects).where(eq(projects.id, setup.projectId));
    expect(
      await appContext.storeEntryRepo.usageByProject(setup.projectId, NOW),
    ).toEqual({ entries: 0, bytes: 0 });
  });
});
