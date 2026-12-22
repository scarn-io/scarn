import { beforeAll, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { taskRuns } from "@/lib/db/schema";
import { countStoreCall } from "@/store/store-entry/application/count-store-call";
import { STORE_RUN_CALL_LIMIT } from "@/store/store-entry/domain/store-entry";
import { concurrentTest, fixedTimeProvider } from "tests/utils";
import {
  CODE_STEP_NOW,
  startClaimedScheduledRun,
} from "tests/tasks/task-run/integration/task-run-code-step-test-support";
import {
  createOwnerAndProject,
  createStoreTestHarness,
  rejectionOf,
} from "./store-test-support";

describe("store call counter", () => {
  const timeProvider = fixedTimeProvider(CODE_STEP_NOW);
  const { appContext, apiClient } = createStoreTestHarness(timeProvider);
  const deps = { taskRunRepo: appContext.taskRunRepo, timeProvider };
  let projectId: UuidV7;
  let ownerId: UuidV7;

  beforeAll(async () => {
    const setup = await createOwnerAndProject(apiClient, "calls");
    projectId = setup.projectId;
    ownerId = setup.ownerId;
  });

  const startRun = async () => {
    const claim = await startClaimedScheduledRun(appContext, {
      projectId,
      claimedByUserId: ownerId,
      grants: [],
    });
    return {
      taskRunId: parseUuidV7(claim.task.id),
      claimToken: claim.claimToken,
    };
  };

  const setCount = async (taskRunId: UuidV7, count: number) => {
    await getDb()
      .update(taskRuns)
      .set({ storeCallCount: count })
      .where(eq(taskRuns.id, taskRunId));
  };

  concurrentTest("counts each call under the claim", async () => {
    const run = await startRun();
    expect(await countStoreCall(run.taskRunId, run.claimToken, deps)).toBe(1);
    expect(await countStoreCall(run.taskRunId, run.claimToken, deps)).toBe(2);
  });

  concurrentTest(
    "the 1000th call succeeds and the 1001st gets STORE_RUN_CALL_LIMIT",
    async () => {
      const run = await startRun();
      await setCount(run.taskRunId, STORE_RUN_CALL_LIMIT - 1);

      expect(await countStoreCall(run.taskRunId, run.claimToken, deps)).toBe(
        STORE_RUN_CALL_LIMIT,
      );
      expect(
        await rejectionOf(countStoreCall(run.taskRunId, run.claimToken, deps)),
      ).toMatchObject({
        code: "STORE_RUN_CALL_LIMIT",
        status: 429,
        meta: { limit: STORE_RUN_CALL_LIMIT },
      });
    },
  );

  concurrentTest("a wrong claim token is refused", async () => {
    const run = await startRun();
    expect(
      await rejectionOf(countStoreCall(run.taskRunId, "not-the-claim", deps)),
    ).toMatchObject({ code: "TASK_OWNERSHIP_CONFLICT", status: 409 });

    await setCount(run.taskRunId, STORE_RUN_CALL_LIMIT);
    expect(
      await rejectionOf(countStoreCall(run.taskRunId, "not-the-claim", deps)),
    ).toMatchObject({ code: "TASK_OWNERSHIP_CONFLICT" });
  });

  concurrentTest("a lapsed lease is refused", async () => {
    const run = await startRun();
    const later = fixedTimeProvider(
      new Date(CODE_STEP_NOW.getTime() + 120_000),
    );
    expect(
      await rejectionOf(
        countStoreCall(run.taskRunId, run.claimToken, {
          ...deps,
          timeProvider: later,
        }),
      ),
    ).toMatchObject({ code: "TASK_OWNERSHIP_CONFLICT" });
  });

  concurrentTest("a reclaim resets the count to 0", async () => {
    const run = await startRun();
    await setCount(run.taskRunId, STORE_RUN_CALL_LIMIT);
    const reclaimedAt = new Date(CODE_STEP_NOW.getTime() + 120_000);
    const newToken = `claim-${crypto.randomUUID()}`;

    const reclaimed = await appContext.taskRunRepo.claim(run.taskRunId, {
      workerId: "store-call-count",
      claimedByUserId: ownerId,
      claimToken: newToken,
      claimedAt: reclaimedAt,
      startedAt: reclaimedAt,
      leaseExpiresAt: new Date(reclaimedAt.getTime() + 60_000),
    });
    expect(reclaimed).not.toBeNull();

    const afterReclaim = {
      ...deps,
      timeProvider: fixedTimeProvider(reclaimedAt),
    };
    expect(
      await rejectionOf(
        countStoreCall(run.taskRunId, run.claimToken, afterReclaim),
      ),
    ).toMatchObject({ code: "TASK_OWNERSHIP_CONFLICT" });
    expect(await countStoreCall(run.taskRunId, newToken, afterReclaim)).toBe(1);
  });

  concurrentTest(
    "saving the run under a new claim resets the count",
    async () => {
      const run = await startRun();
      await setCount(run.taskRunId, 5);
      const loaded = await appContext.taskRunRepo.load(run.taskRunId);
      if (!loaded) {
        throw new Error("Expected the run");
      }

      await appContext.taskRunRepo.save(loaded);
      expect(await countStoreCall(run.taskRunId, run.claimToken, deps)).toBe(6);

      const newToken = `claim-${crypto.randomUUID()}`;
      await getDb()
        .update(taskRuns)
        .set({ claimToken: newToken, storeCallCount: 7 })
        .where(eq(taskRuns.id, run.taskRunId));
      await appContext.taskRunRepo.save(loaded);
      expect(await countStoreCall(run.taskRunId, run.claimToken, deps)).toBe(1);
    },
  );

  concurrentTest("completing the run keeps its count", async () => {
    const run = await startRun();
    await countStoreCall(run.taskRunId, run.claimToken, deps);
    await countStoreCall(run.taskRunId, run.claimToken, deps);
    const loaded = await appContext.taskRunRepo.load(run.taskRunId);
    if (!loaded) {
      throw new Error("Expected the run");
    }

    await appContext.taskRunRepo.save(
      loaded.complete("succeeded", CODE_STEP_NOW, {
        resultJson: null,
        errorJson: null,
      }),
    );

    const [row] = await getDb()
      .select({
        claimToken: taskRuns.claimToken,
        storeCallCount: taskRuns.storeCallCount,
      })
      .from(taskRuns)
      .where(eq(taskRuns.id, run.taskRunId));
    expect(row).toEqual({ claimToken: null, storeCallCount: 2 });
  });
});
