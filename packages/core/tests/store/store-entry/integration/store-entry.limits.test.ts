import { beforeAll, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { PLAN_LIMITS_CONFIG } from "@/billing/plan/domain/plan-limits";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { projectStoreEntries } from "@/lib/db/schema";
import { applyStoreWrites } from "@/store/store-entry/application/apply-store-writes";
import { getStoreEntry } from "@/store/store-entry/application/get-store-entry";
import { getStoreUsage } from "@/store/store-entry/application/get-store-usage";
import { listStoreEntries } from "@/store/store-entry/application/list-store-entries";
import type { StoreActor } from "@/store/store-entry/domain/store-actor";
import {
  createOwnerAndProject,
  createStoreTestHarness,
  movableClock,
  uniqueNamespace,
  userActor,
  rejectionOf,
} from "./store-test-support";

const FREE_ENTRY_CAP = PLAN_LIMITS_CONFIG.free.maxStoreEntriesPerProject;

/** Stores `count` one-byte entries in namespace `filler` of `projectId`. */
const fillProject = async (projectId: UuidV7, count: number) => {
  await getDb().execute(sql`
    insert into ${projectStoreEntries}
      (id, project_id, namespace, key, value_json, version, size_bytes, created_at, updated_at)
    select gen_random_uuid(), ${projectId}, 'filler', 'k' || n, '1'::jsonb, 1, 1, now(), now()
    from generate_series(1, ${count}) as n
  `);
};

/**
 * TTL expiry and the entry cap. Not concurrent: the TTL tests move a shared
 * clock, and `deleteExpired` sweeps every project.
 */
describe("store entries: TTL and the entry cap", () => {
  const { clock, advanceSeconds } = movableClock(
    new Date("2030-01-01T00:00:00.000Z"),
  );
  const { appContext, apiClient, deps } = createStoreTestHarness(clock);
  let projectId: UuidV7;
  let owner: StoreActor;

  beforeAll(async () => {
    const setup = await createOwnerAndProject(apiClient, "limits");
    projectId = setup.projectId;
    owner = userActor(appContext, setup.ownerId);
  });

  test("an expired entry reads as missing, and a set over it is a create", async () => {
    const namespace = uniqueNamespace();
    await applyStoreWrites(
      owner,
      {
        projectId,
        namespace,
        set: {
          short: { value: "s", ttlSeconds: 60 },
          long: { value: "l", ttlSeconds: 3600 },
        },
      },
      deps,
    );
    expect(
      await getStoreEntry(owner, { projectId, namespace, key: "short" }, deps),
    ).toMatchObject({ expiresAt: "2030-01-01T00:01:00.000Z" });

    advanceSeconds(61);

    expect(
      await getStoreEntry(owner, { projectId, namespace, key: "short" }, deps),
    ).toBeNull();
    const page = await listStoreEntries(owner, { projectId, namespace }, deps);
    expect(page.items.map((entry) => entry.key)).toEqual(["long"]);
    expect(await getStoreUsage(owner, { projectId }, deps)).toMatchObject({
      entries: 1,
    });

    const recreated = await applyStoreWrites(
      owner,
      {
        projectId,
        namespace,
        set: { short: { value: "again", ifVersion: 0 } },
      },
      deps,
    );
    expect(recreated.delta.entries).toBe(1);
    expect(recreated.written[0]).toMatchObject({
      value: "again",
      expiresAt: null,
    });
  });

  test("deleteExpired removes expired entries and reports bytes freed per org", async () => {
    const setup = await createOwnerAndProject(apiClient, "sweep");
    const actor = userActor(appContext, setup.ownerId);
    await applyStoreWrites(
      actor,
      {
        projectId: setup.projectId,
        namespace: "sweep",
        set: {
          gone: { value: "12345678", ttlSeconds: 60 },
          kept: { value: 1 },
        },
      },
      deps,
    );
    advanceSeconds(120);

    const freed = await appContext.storeEntryRepo.deleteExpired(
      clock.now(),
      1000,
    );

    const project = await appContext.projectRepo.load(setup.projectId);
    if (!project) {
      throw new Error("Expected the project to exist");
    }
    expect(freed).toContainEqual({ orgId: project.orgId, bytes: 10 });
    expect(
      await appContext.storeEntryRepo.usageByProject(
        setup.projectId,
        clock.now(),
      ),
    ).toEqual({ entries: 1, bytes: 1 });
    expect(
      await appContext.storeEntryRepo.deleteExpired(clock.now(), 1000),
    ).not.toContainEqual(expect.objectContaining({ orgId: project.orgId }));
  });

  test("the entry cap counts the call's net new keys", async () => {
    const setup = await createOwnerAndProject(apiClient, "cap");
    await fillProject(
      setup.projectId,
      PLAN_LIMITS_CONFIG.free.maxStoreEntriesPerProject - 3,
    );
    const actor = userActor(appContext, setup.ownerId);
    const ns = "cap";
    const apply = (body: {
      set?: Record<string, { value: number }>;
      delete?: Record<string, object>;
    }) =>
      applyStoreWrites(
        actor,
        { projectId: setup.projectId, namespace: ns, ...body },
        deps,
      );

    await apply({ set: { a: { value: 1 }, b: { value: 2 } } });
    expect(
      await rejectionOf(apply({ set: { c: { value: 3 }, d: { value: 4 } } })),
    ).toMatchObject({
      code: "STORE_PROJECT_FULL",
      meta: { current: FREE_ENTRY_CAP - 1, limit: FREE_ENTRY_CAP },
    });

    await apply({
      set: { a: { value: 10 }, b: { value: 20 }, c: { value: 3 } },
    });
    await apply({ set: { d: { value: 4 } }, delete: { a: {} } });
    expect(
      await rejectionOf(apply({ set: { e: { value: 5 } } })),
    ).toMatchObject({
      code: "STORE_PROJECT_FULL",
      meta: { current: FREE_ENTRY_CAP, limit: FREE_ENTRY_CAP },
    });
    expect(
      await getStoreUsage(actor, { projectId: setup.projectId }, deps),
    ).toMatchObject({ entries: FREE_ENTRY_CAP });
  });
});
