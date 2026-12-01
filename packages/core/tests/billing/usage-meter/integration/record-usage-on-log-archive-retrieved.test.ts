import { describe, expect } from "bun:test";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { PLAN_LIMITS_CONFIG } from "@/billing/plan/domain/plan-limits";
import { RecordUsageOnLogArchiveRetrieved } from "@/billing/usage-meter/application/record-usage-on-log-archive-retrieved";
import { LogArchiveRetrievedDomainEvent } from "@/tasks/task-log/domain/log-archive-retrieved.domain-event";
import { concurrentTest, fixedTimeProvider } from "tests/utils";
import {
  NOW,
  handleInSavepoint,
  limitReachedRecorder,
  seedMeter,
  usageMeterRepo,
} from "./usage-meter-test-utils";

const READ_CAP = PLAN_LIMITS_CONFIG.free.maxReadsPerMonth;

/**
 * `RecordUsageOnLogArchiveRetrieved` against the real meter table: one read
 * lands in one statement; a read over the cap throws and its savepoint rolls
 * the read back.
 */
describe("RecordUsageOnLogArchiveRetrieved", () => {
  const retrieve = async (orgId: UuidV7) => {
    const { dispatcher, reached } = limitReachedRecorder();
    const handler = new RecordUsageOnLogArchiveRetrieved({
      usageMeterRepo,
      timeProvider: fixedTimeProvider(NOW),
      domainEventDispatcher: dispatcher,
    });
    const result = await handleInSavepoint(
      handler,
      new LogArchiveRetrievedDomainEvent({
        orgId,
        projectId: createUuidV7(),
        taskRunId: createUuidV7(),
      }),
      orgId,
    );
    return { ...result, reached };
  };

  concurrentTest(
    "starts the period's meter on the default plan with one read",
    async () => {
      const orgId = createUuidV7();

      const { meter } = await retrieve(orgId);

      expect(meter?.toJSON()).toMatchObject({
        planId: "free",
        writes: 0,
        reads: 1,
        storageBytes: 0,
        signalTokens: 0,
      });
    },
  );

  concurrentTest(
    "adds one read to an existing meter, leaving other counters",
    async () => {
      const orgId = createUuidV7();
      await seedMeter(orgId, { writes: 4, reads: 7, storageBytes: 1_000 });

      const { meter, reached } = await retrieve(orgId);

      expect(meter?.toJSON()).toMatchObject({
        writes: 4,
        reads: 8,
        storageBytes: 1_000,
      });
      expect(reached).toEqual([]);
    },
  );

  concurrentTest(
    "reaching the read cap publishes UsageLimitReached",
    async () => {
      const orgId = createUuidV7();
      await seedMeter(orgId, { reads: READ_CAP - 1 });

      const { meter, reached } = await retrieve(orgId);

      expect(meter?.reads).toBe(READ_CAP);
      expect(reached).toEqual(["read"]);
    },
  );

  concurrentTest("a read over the cap throws and is not recorded", async () => {
    const orgId = createUuidV7();
    await seedMeter(orgId, { reads: READ_CAP });

    const { meter, reached, thrown } = await retrieve(orgId);

    expect(thrown).toMatchObject({ code: "USAGE_LIMIT_EXCEEDED_READ" });
    expect(meter?.reads).toBe(READ_CAP);
    expect(reached).toEqual([]);
  });
});
