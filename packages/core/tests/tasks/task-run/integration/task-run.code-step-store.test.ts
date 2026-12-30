import { beforeAll, describe, expect } from "bun:test";
import { and, eq } from "drizzle-orm";
import { createApp } from "@scarn/api/app";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { createScarnTreaty } from "tests/treaty";
import { createAppContext } from "@/lib/di";
import { getDb } from "@/lib/db";
import { projectMemberships, taskRuns } from "@/lib/db/schema";
import { STORE_RUN_CALL_LIMIT } from "@/store/store-entry/domain/store-entry";
import type { Grant } from "@/tasks/task/contracts/grants";
import type { AnyJsonValue } from "@/common/contracts/json";
import { concurrentTest, fixedTimeProvider, unwrapAsync } from "tests/utils";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import {
  CODE_STEP_NOW as NOW,
  startClaimedScheduledRun,
} from "./task-run-code-step-test-support";
import type { Claim } from "./task-run-create-work-item-test-support";

/**
 * A code step's `context.store` calls through the claim-token routes
 * (`POST /task-runs/:id/store-get|store-list|store-apply`): each write
 * commits when the call returns, whatever the run does next.
 */
describe("task run code-step store", () => {
  const appContext = createAppContext({ timeProvider: fixedTimeProvider(NOW) });
  const apiClient = createScarnTreaty(createApp(appContext));
  let projectId: UuidV7 | undefined;
  let ownerUserId: UuidV7 | undefined;
  let ownerHeaders: Record<string, string> | undefined;

  beforeAll(async () => {
    const owner = await createTestUserAndSession({
      email: `task-run-code-step-store-${crypto.randomUUID()}@example.com`,
    });
    ownerUserId = parseUuidV7(owner.userId);
    ownerHeaders = owner.authHeaders;
    const project = await unwrapAsync(
      apiClient.api.projects.post(
        {
          name: "Task Run Code Step Store Project",
          description: "Project for code-step store tests",
          gitUrl: "https://github.com/example/test-project.git",
        },
        { headers: { ...owner.authHeaders } },
      ),
    );
    projectId = parseUuidV7(project.id);
  });

  const requireSetup = () => {
    if (!projectId || !ownerUserId || !ownerHeaders) {
      throw new Error("Expected setup to complete");
    }
    return { projectId, ownerUserId, ownerHeaders };
  };

  type StoreValue = AnyJsonValue;

  const namespace = () => `ns-${crypto.randomUUID().slice(0, 8)}`;

  const storeGrant = (action: "read" | "write", ns: string): Grant => ({
    resource: "store",
    action,
    namespace: ns,
  });

  const startRun = async (grants: Grant[], claimedByUserId?: UuidV7) => {
    const { projectId, ownerUserId } = requireSetup();
    return await startClaimedScheduledRun(appContext, {
      projectId,
      claimedByUserId: claimedByUserId ?? ownerUserId,
      grants,
    });
  };

  const routes = (claim: Claim) =>
    apiClient.api["task-runs"]({ taskRunId: claim.task.id });

  const get = async (claim: Claim, ns: string, key: string) =>
    await routes(claim)["store-get"].post({
      claimToken: claim.claimToken,
      namespace: ns,
      key,
    });

  const list = async (claim: Claim, ns: string) =>
    await routes(claim)["store-list"].post({
      claimToken: claim.claimToken,
      namespace: ns,
    });

  const apply = async (
    claim: Claim,
    ns: string,
    writes: {
      set?: Record<string, { value: StoreValue; ifVersion?: number }>;
      delete?: Record<string, { ifVersion?: number }>;
    },
  ) =>
    await routes(claim)["store-apply"].post({
      claimToken: claim.claimToken,
      namespace: ns,
      ...writes,
    });

  const set = async (
    claim: Claim,
    ns: string,
    key: string,
    value: StoreValue,
    ifVersion?: number,
  ) =>
    await apply(claim, ns, {
      set: {
        [key]: { value, ...(ifVersion === undefined ? {} : { ifVersion }) },
      },
    });

  type StoreRefusal = {
    status: unknown;
    code?: string;
    failures?: { key: string; code: string }[];
    meta?: Record<string, unknown>;
  };

  const errorOf = (response: {
    error: { status: unknown; value: unknown } | null;
  }): StoreRefusal => {
    if (!response.error) {
      throw new Error("Expected the call to be refused");
    }
    const value = response.error.value as Omit<StoreRefusal, "status">;
    return { ...value, status: response.error.status };
  };

  const setStoreCallCount = async (taskRunId: string, count: number) => {
    await getDb()
      .update(taskRuns)
      .set({ storeCallCount: count })
      .where(eq(taskRuns.id, parseUuidV7(taskRunId)));
  };

  concurrentTest(
    "a write is visible to another run straight away, recorded as the run and its claiming user",
    async () => {
      const { ownerUserId } = requireSetup();
      const ns = namespace();
      const writer = await startRun([storeGrant("write", ns)]);
      const reader = await startRun([storeGrant("read", ns)]);

      const written = await unwrapAsync(set(writer, ns, "cursor", { page: 3 }));
      expect(written.written).toMatchObject([
        {
          key: "cursor",
          value: { page: 3 },
          version: 1,
          updatedByTaskRunId: writer.task.id,
          updatedByUserId: ownerUserId,
        },
      ]);

      expect(
        (await unwrapAsync(get(reader, ns, "cursor"))).entry,
      ).toMatchObject({ key: "cursor", value: { page: 3 }, version: 1 });
      expect(await unwrapAsync(list(reader, ns))).toMatchObject({
        items: [{ key: "cursor", value: { page: 3 } }],
        nextAfter: null,
      });
      expect((await unwrapAsync(get(reader, ns, "missing"))).entry).toBeNull();
    },
  );

  concurrentTest("a write stays after its run fails", async () => {
    const { ownerHeaders } = requireSetup();
    const ns = namespace();
    const writer = await startRun([storeGrant("write", ns)]);
    await unwrapAsync(set(writer, ns, "kept", "before the failure"));

    await unwrapAsync(
      routes(writer).completions.post(
        {
          claimToken: writer.claimToken,
          status: "failed",
          resultJson: null,
          errorJson: { message: "The step threw" },
        },
        { headers: ownerHeaders },
      ),
    );

    const reader = await startRun([storeGrant("read", ns)]);
    expect((await unwrapAsync(get(reader, ns, "kept"))).entry).toMatchObject({
      value: "before the failure",
    });
  });

  concurrentTest(
    "a namespace the step has no grant on gets 422 STORE_GRANT_MISSING",
    async () => {
      const ns = namespace();
      const claim = await startRun([storeGrant("write", namespace())]);

      expect(errorOf(await set(claim, ns, "k", 1))).toMatchObject({
        status: 422,
        code: "STORE_GRANT_MISSING",
      });
      expect(errorOf(await get(claim, ns, "k"))).toMatchObject({
        status: 422,
        code: "STORE_GRANT_MISSING",
      });
    },
  );

  concurrentTest(
    "a read grant reads but its apply gets 422 STORE_GRANT_MISSING",
    async () => {
      const ns = namespace();
      const claim = await startRun([storeGrant("read", ns)]);

      expect((await unwrapAsync(get(claim, ns, "k"))).entry).toBeNull();
      expect(errorOf(await set(claim, ns, "k", 1))).toMatchObject({
        status: 422,
        code: "STORE_GRANT_MISSING",
      });
      expect(
        errorOf(await apply(claim, ns, { delete: { k: {} } })),
      ).toMatchObject({ status: 422, code: "STORE_GRANT_MISSING" });
    },
  );

  concurrentTest(
    "the claiming user's permission is checked on every call",
    async () => {
      const { projectId } = requireSetup();
      const member = await createTestUserAndSession({
        email: `task-run-code-step-store-member-${crypto.randomUUID()}@example.com`,
      });
      const memberId = parseUuidV7(member.userId);
      await getDb()
        .insert(projectMemberships)
        .values({ projectId, userId: memberId, role: "write" });
      const ns = namespace();
      const claim = await startRun([storeGrant("write", ns)], memberId);
      await unwrapAsync(set(claim, ns, "k", 1));

      await getDb()
        .update(projectMemberships)
        .set({ role: "read" })
        .where(
          and(
            eq(projectMemberships.projectId, projectId),
            eq(projectMemberships.userId, memberId),
          ),
        );
      expect(errorOf(await set(claim, ns, "k", 2)).status).toBe(403);
      expect((await unwrapAsync(get(claim, ns, "k"))).entry).toMatchObject({
        value: 1,
      });

      await getDb()
        .delete(projectMemberships)
        .where(
          and(
            eq(projectMemberships.projectId, projectId),
            eq(projectMemberships.userId, memberId),
          ),
        );
      expect([403, 404]).toContain(
        errorOf(await get(claim, ns, "k")).status as number,
      );
    },
  );

  concurrentTest(
    "a run that lost its claim can't read or write (409)",
    async () => {
      const ns = namespace();
      const claim = await startRun([storeGrant("write", ns)]);
      const stale = { ...claim, claimToken: "claim-lost" };

      expect(errorOf(await set(stale, ns, "k", 1))).toMatchObject({
        status: 409,
        code: "TASK_OWNERSHIP_CONFLICT",
      });
      expect(errorOf(await get(stale, ns, "k"))).toMatchObject({
        status: 409,
      });

      await getDb()
        .update(taskRuns)
        .set({ status: "failed" })
        .where(eq(taskRuns.id, parseUuidV7(claim.task.id)));
      expect(errorOf(await set(claim, ns, "k", 1))).toMatchObject({
        status: 409,
        code: "TASK_OWNERSHIP_CONFLICT",
      });

      const reader = await startRun([storeGrant("read", ns)]);
      expect((await unwrapAsync(get(reader, ns, "k"))).entry).toBeNull();
    },
  );

  concurrentTest(
    "two runs racing with the same ifVersion: one succeeds, one gets STORE_VERSION_CONFLICT",
    async () => {
      const ns = namespace();
      const first = await startRun([storeGrant("write", ns)]);
      const second = await startRun([storeGrant("write", ns)]);
      await unwrapAsync(set(first, ns, "lock", "initial"));

      const results = await Promise.all([
        set(first, ns, "lock", "first", 1),
        set(second, ns, "lock", "second", 1),
      ]);

      const succeeded = results.filter((result) => result.error === null);
      const refused = results.filter((result) => result.error !== null);
      expect(succeeded).toHaveLength(1);
      expect(refused).toHaveLength(1);
      const [conflict] = refused;
      if (!conflict) {
        throw new Error("Expected one refusal");
      }
      expect(errorOf(conflict)).toMatchObject({
        status: 409,
        code: "STORE_VERSION_CONFLICT",
        failures: [{ key: "lock", code: "STORE_VERSION_CONFLICT" }],
      });
      expect((await unwrapAsync(get(first, ns, "lock"))).entry).toMatchObject({
        version: 2,
        value: succeeded[0]?.data.written[0]?.value,
      });
    },
  );

  concurrentTest(
    "a refused apply leaves every key unchanged and returns its failures",
    async () => {
      const ns = namespace();
      const claim = await startRun([storeGrant("write", ns)]);
      await unwrapAsync(
        apply(claim, ns, { set: { a: { value: "a1" }, b: { value: "b1" } } }),
      );

      const refused = await apply(claim, ns, {
        set: {
          a: { value: "a2" },
          b: { value: "b2", ifVersion: 7 },
          c: { value: "sk-live-looks-secret" },
        },
        delete: { a: {} },
      });

      const error = errorOf(refused);
      expect(error.status).toBe(422);
      expect(error.failures).toContainEqual({
        key: "a",
        code: "STORE_DUPLICATE_KEY",
      });
      expect(error.failures).toContainEqual({
        key: "b",
        code: "STORE_VERSION_CONFLICT",
      });
      expect(await unwrapAsync(list(claim, ns))).toMatchObject({
        items: [
          { key: "a", value: "a1", version: 1 },
          { key: "b", value: "b1", version: 1 },
        ],
      });
    },
  );

  concurrentTest(
    "the 1,001st store call gets STORE_RUN_CALL_LIMIT, and a reclaim starts from zero",
    async () => {
      const { ownerUserId } = requireSetup();
      const ns = namespace();
      const claim = await startRun([storeGrant("write", ns)]);
      await setStoreCallCount(claim.task.id, STORE_RUN_CALL_LIMIT - 1);

      await unwrapAsync(set(claim, ns, "k", "the 1000th call"));
      expect(errorOf(await get(claim, ns, "k"))).toMatchObject({
        status: 429,
        code: "STORE_RUN_CALL_LIMIT",
        meta: { limit: STORE_RUN_CALL_LIMIT },
      });
      expect(errorOf(await set(claim, ns, "k", "refused"))).toMatchObject({
        code: "STORE_RUN_CALL_LIMIT",
      });

      const reclaimedAt = new Date(NOW.getTime() + 120_000);
      const newToken = `claim-${crypto.randomUUID()}`;
      const reclaimed = await appContext.taskRunRepo.claim(
        parseUuidV7(claim.task.id),
        {
          workerId: "code-step-store",
          claimedByUserId: ownerUserId,
          claimToken: newToken,
          claimedAt: reclaimedAt,
          startedAt: reclaimedAt,
          leaseExpiresAt: new Date(reclaimedAt.getTime() + 60_000),
        },
      );
      expect(reclaimed).not.toBeNull();
      const retry = { ...claim, claimToken: newToken };
      const later = createScarnTreaty(
        createApp(
          createAppContext({ timeProvider: fixedTimeProvider(reclaimedAt) }),
        ),
      );
      const retried = later.api["task-runs"]({ taskRunId: retry.task.id });

      expect(
        errorOf(
          await retried["store-get"].post({
            claimToken: claim.claimToken,
            namespace: ns,
            key: "k",
          }),
        ),
      ).toMatchObject({ status: 409, code: "TASK_OWNERSHIP_CONFLICT" });
      const read = await unwrapAsync(
        retried["store-get"].post({
          claimToken: newToken,
          namespace: ns,
          key: "k",
        }),
      );
      expect(read.entry).toMatchObject({ value: "the 1000th call" });
      const [row] = await getDb()
        .select({ count: taskRuns.storeCallCount })
        .from(taskRuns)
        .where(eq(taskRuns.id, parseUuidV7(claim.task.id)));
      expect(row?.count).toBe(1);
    },
  );
});
