import { describe, expect } from "bun:test";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { PLAN_LIMITS_CONFIG } from "@/billing/plan/domain/plan-limits";
import { RecordUsageOnSessionSaved } from "@/billing/usage-meter/application/record-usage-on-session-saved";
import { SessionSavedDomainEvent } from "@/tasks/task-run/domain/session-saved.domain-event";
import { concurrentTest, fixedTimeProvider } from "tests/utils";
import {
  NOW,
  handleInSavepoint,
  limitReachedRecorder,
  recordingLogger,
  seedMeter,
  usageMeterRepo,
} from "./usage-meter-test-utils";

const STORAGE_CAP = PLAN_LIMITS_CONFIG.free.maxStorageBytes;
const WRITE_CAP = PLAN_LIMITS_CONFIG.free.maxWritesPerMonth;

/**
 * `RecordUsageOnSessionSaved` against the real meter table: one write and the
 * session's bytes land in one statement. It never throws a usage limit: a
 * write past the write cap and bytes past the storage cap are each taken back
 * off and logged.
 */
describe("RecordUsageOnSessionSaved", () => {
  const save = async (orgId: UuidV7, sizeBytes: number) => {
    const { dispatcher, reached } = limitReachedRecorder();
    const { logger, warnings } = recordingLogger();
    const handler = new RecordUsageOnSessionSaved({
      usageMeterRepo,
      timeProvider: fixedTimeProvider(NOW),
      domainEventDispatcher: dispatcher,
      logger,
    });
    const result = await handleInSavepoint(
      handler,
      new SessionSavedDomainEvent({
        orgId,
        projectId: createUuidV7(),
        taskRunId: createUuidV7(),
        sizeBytes,
      }),
      orgId,
    );
    return { ...result, reached, warnings };
  };

  concurrentTest(
    "starts the period's meter on the default plan with one write and the bytes",
    async () => {
      const orgId = createUuidV7();

      const { meter, reached } = await save(orgId, 300);

      expect(meter?.toJSON()).toMatchObject({
        planId: "free",
        writes: 1,
        storageBytes: 300,
      });
      expect(reached).toEqual([]);
    },
  );

  concurrentTest(
    "adds one write and the bytes to an existing meter",
    async () => {
      const orgId = createUuidV7();
      await seedMeter(orgId, { writes: 4, reads: 7, storageBytes: 1_000 });

      const { meter, warnings } = await save(orgId, 300);

      expect(meter?.toJSON()).toMatchObject({
        writes: 5,
        reads: 7,
        storageBytes: 1_300,
      });
      expect(warnings).toEqual([]);
    },
  );

  concurrentTest(
    "reaching the storage cap publishes UsageLimitReached",
    async () => {
      const orgId = createUuidV7();
      await seedMeter(orgId, { storageBytes: STORAGE_CAP - 300 });

      const { meter, reached } = await save(orgId, 300);

      expect(meter?.storageBytes).toBe(STORAGE_CAP);
      expect(reached).toEqual(["storage"]);
    },
  );

  concurrentTest(
    "at the write cap the write is skipped and logged, and the bytes are still added",
    async () => {
      const orgId = createUuidV7();
      await seedMeter(orgId, { writes: WRITE_CAP, storageBytes: 1_000 });

      const { meter, reached, warnings, thrown } = await save(orgId, 300);

      expect(thrown).toBeNull();
      expect(meter?.writes).toBe(WRITE_CAP);
      expect(meter?.storageBytes).toBe(1_300);
      expect(reached).toEqual([]);
      expect(warnings).toHaveLength(1);
    },
  );

  concurrentTest(
    "bytes over the storage cap are left off and logged, and the write is kept",
    async () => {
      const orgId = createUuidV7();
      await seedMeter(orgId, { writes: 4, storageBytes: STORAGE_CAP - 10 });

      const { meter, reached, warnings } = await save(orgId, 300);

      expect(meter?.writes).toBe(5);
      expect(meter?.storageBytes).toBe(STORAGE_CAP - 10);
      expect(reached).toEqual([]);
      expect(warnings).toHaveLength(1);
    },
  );

  concurrentTest(
    "over both caps neither the write nor the bytes are kept",
    async () => {
      const orgId = createUuidV7();
      await seedMeter(orgId, {
        writes: WRITE_CAP,
        storageBytes: STORAGE_CAP - 10,
      });

      const { meter, reached, warnings, thrown } = await save(orgId, 300);

      expect(thrown).toBeNull();
      expect(meter?.writes).toBe(WRITE_CAP);
      expect(meter?.storageBytes).toBe(STORAGE_CAP - 10);
      expect(reached).toEqual([]);
      expect(warnings).toHaveLength(2);
    },
  );

  concurrentTest(
    "the write that crosses into the storage overflow path publishes the write limit it reached",
    async () => {
      const orgId = createUuidV7();
      await seedMeter(orgId, {
        writes: WRITE_CAP - 1,
        storageBytes: STORAGE_CAP - 10,
      });

      const { meter, reached } = await save(orgId, 300);

      expect(meter?.writes).toBe(WRITE_CAP);
      expect(meter?.storageBytes).toBe(STORAGE_CAP - 10);
      expect(reached).toEqual(["write"]);
    },
  );
});
