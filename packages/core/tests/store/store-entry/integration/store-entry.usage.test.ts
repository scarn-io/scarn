import { beforeAll, describe, expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";
import { PLAN_LIMITS_CONFIG } from "@/billing/plan/domain/plan-limits";
import type { PlanId } from "@/billing/plan/contracts/plan-contracts";
import { reconcileStorageUsage } from "@/billing/usage-meter/application/reconcile-storage-usage";
import { currentBillingPeriod } from "@/billing/usage-meter/domain/billing-period";
import { STORAGE_RETENTION_DAYS } from "@/billing/usage-meter/domain/storage-retention";
import { UsageMeter } from "@/billing/usage-meter/domain/usage-meter-entity";
import { DrizzleStorageUsageReader } from "@/billing/usage-meter/infra/drizzle-storage-usage-reader";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { projectStoreEntries, usageMeters } from "@/lib/db/schema";
import { UsageLimitExceededError } from "@/lib/errors";
import { applyStoreWrites } from "@/store/store-entry/application/apply-store-writes";
import { getStoreEntry } from "@/store/store-entry/application/get-store-entry";
import { getStoreUsage } from "@/store/store-entry/application/get-store-usage";
import { pruneExpiredStoreEntries } from "@/store/store-entry/application/prune-expired-store-entries";
import type { StoreActor } from "@/store/store-entry/domain/store-actor";
import {
  createOwnerAndProject,
  createStoreTestHarness,
  movableClock,
  rejectionOf,
  userActor,
} from "./store-test-support";

const FREE_STORAGE_CAP = PLAN_LIMITS_CONFIG.free.maxStorageBytes;
const FREE_ENTRY_CAP = PLAN_LIMITS_CONFIG.free.maxStoreEntriesPerProject;

/**
 * Store bytes on the org's usage meter: the entry cap from the plan, the
 * shared storage cap, the expiry sweep and reconciliation. Not concurrent:
 * the tests move a shared clock, and the sweep deletes every project's
 * expired entries.
 */
describe("store entries: usage metering", () => {
  const { clock, advanceSeconds } = movableClock(
    new Date("2031-03-10T00:00:00.000Z"),
  );
  const { appContext, apiClient, deps } = createStoreTestHarness(clock);
  const period = currentBillingPeriod(clock.now());
  const reader = new DrizzleStorageUsageReader();

  type Project = { projectId: UuidV7; orgId: UuidV7; actor: StoreActor };

  const newProject = async (
    label: string,
    planId: PlanId,
    counts: { writes?: number; reads?: number; storageBytes?: number } = {},
  ): Promise<Project> => {
    const setup = await createOwnerAndProject(apiClient, label);
    const project = await appContext.projectRepo.load(setup.projectId);
    if (!project) {
      throw new Error("Expected the project to exist");
    }
    await appContext.usageMeterRepo.save(
      UsageMeter.rehydrate({
        orgId: project.orgId,
        period,
        planId,
        writes: counts.writes ?? 0,
        reads: counts.reads ?? 0,
        storageBytes: counts.storageBytes ?? 0,
        signalTokens: 0,
      }),
    );
    return {
      projectId: setup.projectId,
      orgId: project.orgId,
      actor: userActor(appContext, setup.ownerId),
    };
  };

  const meterOf = async (orgId: UuidV7) => {
    const meter = await appContext.usageMeterRepo.loadForPeriod(orgId, period);
    if (!meter) {
      throw new Error("Expected a meter");
    }
    return meter;
  };

  const set = (
    project: Project,
    entries: Record<string, { value: string; ttlSeconds?: number }>,
    namespace = "usage",
  ) =>
    applyStoreWrites(
      project.actor,
      { projectId: project.projectId, namespace, set: entries },
      deps,
    );

  const fill = async (projectId: UuidV7, count: number) => {
    await getDb().execute(sql`
      insert into ${projectStoreEntries}
        (id, project_id, namespace, key, value_json, version, size_bytes, created_at, updated_at)
      select gen_random_uuid(), ${projectId}, 'filler', 'k' || n, '1'::jsonb, 1, 1, now(), now()
      from generate_series(1, ${count}) as n
    `);
  };

  let freeProject: Project;

  beforeAll(async () => {
    freeProject = await newProject("metered", "free");
  });

  test("the meter's storageBytes follows sets, shrinking writes and deletes, and writes and reads stay unchanged", async () => {
    const project = await newProject("follows", "free", {
      writes: 7,
      reads: 9,
    });

    const grown = await set(project, {
      a: { value: "x".repeat(98) },
      b: { value: "y".repeat(8) },
    });
    expect(grown.delta.bytes).toBe(100 + 10);
    expect(await meterOf(project.orgId)).toMatchObject({
      storageBytes: 110,
      writes: 7,
      reads: 9,
    });

    await set(project, { a: { value: "x".repeat(18) } });
    expect((await meterOf(project.orgId)).storageBytes).toBe(30);

    await applyStoreWrites(
      project.actor,
      { projectId: project.projectId, namespace: "usage", delete: { b: {} } },
      deps,
    );
    await getStoreEntry(
      project.actor,
      { projectId: project.projectId, namespace: "usage", key: "a" },
      deps,
    );
    await getStoreUsage(project.actor, { projectId: project.projectId }, deps);
    expect(await meterOf(project.orgId)).toMatchObject({
      storageBytes: 20,
      writes: 7,
      reads: 9,
    });
  });

  test("a growing write is allowed at the monthly write cap", async () => {
    const project = await newProject("write-cap", "free", {
      writes: PLAN_LIMITS_CONFIG.free.maxWritesPerMonth,
    });
    await set(project, { k: { value: "v" } });
    expect((await meterOf(project.orgId)).storageBytes).toBe(3);
  });

  test("a growing write over maxStorageBytes is refused with current and limit and changes nothing", async () => {
    const project = await newProject("storage-cap", "free", {
      storageBytes: FREE_STORAGE_CAP - 5,
    });
    await set(project, { k: { value: "a" } });
    expect((await meterOf(project.orgId)).storageBytes).toBe(
      FREE_STORAGE_CAP - 2,
    );

    const refused = await rejectionOf(
      set(project, { k: { value: "abc" }, other: { value: "" } }),
    );
    expect(refused).toBeInstanceOf(UsageLimitExceededError);
    expect(refused).toMatchObject({
      kind: "storage",
      status: 402,
      meta: { current: FREE_STORAGE_CAP - 2, limit: FREE_STORAGE_CAP },
    });
    expect((await meterOf(project.orgId)).storageBytes).toBe(
      FREE_STORAGE_CAP - 2,
    );
    expect(
      await getStoreUsage(
        project.actor,
        { projectId: project.projectId },
        deps,
      ),
    ).toMatchObject({ entries: 1, bytes: 3 });

    await applyStoreWrites(
      project.actor,
      { projectId: project.projectId, namespace: "usage", delete: { k: {} } },
      deps,
    );
    expect((await meterOf(project.orgId)).storageBytes).toBe(
      FREE_STORAGE_CAP - 5,
    );
  });

  test("the entry cap comes from the plan and is skipped on unlimited", async () => {
    await fill(freeProject.projectId, FREE_ENTRY_CAP);
    expect(
      await rejectionOf(set(freeProject, { over: { value: "1" } })),
    ).toMatchObject({
      code: "STORE_PROJECT_FULL",
      meta: { current: FREE_ENTRY_CAP, limit: FREE_ENTRY_CAP },
    });

    const unlimited = await newProject("unlimited", "unlimited", {
      storageBytes: FREE_STORAGE_CAP * 10,
    });
    await fill(unlimited.projectId, FREE_ENTRY_CAP);
    await set(unlimited, { over: { value: "1" } });
    expect(
      await getStoreUsage(
        unlimited.actor,
        { projectId: unlimited.projectId },
        deps,
      ),
    ).toMatchObject({
      entries: FREE_ENTRY_CAP + 1,
      limits: { maxEntries: null, maxStorageBytes: null },
    });
  });

  test("getStoreUsage ignores expired rows and returns the plan's limits", async () => {
    const project = await newProject("usage-limits", "free");
    await set(project, {
      short: { value: "abcd", ttlSeconds: 60 },
      long: { value: "ab" },
    });
    expect(
      await getStoreUsage(
        project.actor,
        { projectId: project.projectId },
        deps,
      ),
    ).toEqual({
      entries: 2,
      bytes: 6 + 4,
      limits: { maxEntries: FREE_ENTRY_CAP, maxStorageBytes: FREE_STORAGE_CAP },
    });

    advanceSeconds(61);

    expect(
      await getStoreUsage(
        project.actor,
        { projectId: project.projectId },
        deps,
      ),
    ).toMatchObject({ entries: 1, bytes: 4 });
  });

  test("the expiry sweep takes the freed bytes off the meter", async () => {
    const project = await newProject("sweep", "free");
    await set(project, {
      gone: { value: "12345678", ttlSeconds: 60 },
      kept: { value: "1" },
    });
    expect((await meterOf(project.orgId)).storageBytes).toBe(10 + 3);

    advanceSeconds(61);
    const swept = await pruneExpiredStoreEntries({
      storeEntryRepo: appContext.storeEntryRepo,
      usageMeterRepo: appContext.usageMeterRepo,
      timeProvider: clock,
    });

    expect(swept.bytesFreed).toBeGreaterThanOrEqual(10);
    expect((await meterOf(project.orgId)).storageBytes).toBe(3);
    const [remaining] = await getDb()
      .select({ count: sql<number>`count(*)::int` })
      .from(projectStoreEntries)
      .where(
        and(
          eq(projectStoreEntries.projectId, project.projectId),
          eq(projectStoreEntries.key, "gone"),
        ),
      );
    expect(remaining?.count).toBe(0);
  });

  test("reconciliation counts unexpired store bytes and the breakdown reports storeBytes", async () => {
    const project = await newProject("reconcile", "free");
    await set(project, {
      live: { value: "abcdef" },
      expiring: { value: "abc", ttlSeconds: 60 },
    });
    advanceSeconds(61);

    const retained = await reader.sumRetainedBytesByOrg(
      clock.now(),
      STORAGE_RETENTION_DAYS,
      undefined,
      project.orgId,
    );
    expect(retained).toEqual([{ orgId: project.orgId, bytes: 8 }]);
    expect(
      await reader.getRetainedBytesBreakdownForOrg(
        project.orgId,
        clock.now(),
        STORAGE_RETENTION_DAYS,
      ),
    ).toEqual({
      artifactBytes: 0,
      logBytes: 0,
      sessionBytes: 0,
      storeBytes: 8,
      filesBytes: 0,
    });

    await reconcileStorageUsage({
      usageMeterRepo: appContext.usageMeterRepo,
      storageUsageReader: reader,
      timeProvider: clock,
      orgId: project.orgId,
    });
    const [row] = await getDb()
      .select({ storageBytes: usageMeters.storageBytes })
      .from(usageMeters)
      .where(
        and(
          eq(usageMeters.orgId, project.orgId),
          eq(usageMeters.period, period),
        ),
      );
    expect(row?.storageBytes).toBe(8);
  });
});
