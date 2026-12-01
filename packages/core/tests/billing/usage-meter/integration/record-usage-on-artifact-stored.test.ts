import { describe, expect } from "bun:test";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { PLAN_LIMITS_CONFIG } from "@/billing/plan/domain/plan-limits";
import { RecordUsageOnArtifactStored } from "@/billing/usage-meter/application/record-usage-on-artifact-stored";
import { UsageMeter } from "@/billing/usage-meter/domain/usage-meter-entity";
import { ArtifactStoredDomainEvent } from "@/tasks/task-artifact/domain/artifact-stored.domain-event";
import { concurrentTest, fixedTimeProvider } from "tests/utils";
import {
  NOW,
  PERIOD,
  handleInSavepoint,
  limitReachedRecorder,
  recordingLogger,
  seedMeter,
  usageMeterRepo,
} from "./usage-meter-test-utils";

const STORAGE_CAP = PLAN_LIMITS_CONFIG.free.maxStorageBytes;
const WRITE_CAP = PLAN_LIMITS_CONFIG.free.maxWritesPerMonth;

/**
 * `RecordUsageOnArtifactStored` against the real meter table: one write and
 * the artifact's bytes land in one statement; bytes over the storage cap are
 * taken back off (logged at error, `storage` limit published) while the write
 * stays; a write over the write cap throws and its savepoint rolls back.
 */
describe("RecordUsageOnArtifactStored", () => {
  const store = async (orgId: UuidV7, sizeBytes: number) => {
    const { dispatcher, reached } = limitReachedRecorder();
    const { logger, errors } = recordingLogger();
    const handler = new RecordUsageOnArtifactStored({
      usageMeterRepo,
      timeProvider: fixedTimeProvider(NOW),
      domainEventDispatcher: dispatcher,
      logger,
    });
    const result = await handleInSavepoint(
      handler,
      new ArtifactStoredDomainEvent({
        orgId,
        projectId: createUuidV7(),
        taskRunId: createUuidV7(),
        artifactId: createUuidV7(),
        sizeBytes,
      }),
      orgId,
    );
    return { ...result, reached, errors };
  };

  concurrentTest(
    "starts the period's meter on the default plan with one write and the bytes",
    async () => {
      const orgId = createUuidV7();

      const { meter, reached } = await store(orgId, 300);

      expect(meter?.toJSON()).toMatchObject({
        planId: "free",
        writes: 1,
        reads: 0,
        storageBytes: 300,
        signalTokens: 0,
      });
      expect(reached).toEqual([]);
    },
  );

  concurrentTest(
    "adds one write and the bytes to an existing meter, leaving other counters",
    async () => {
      const orgId = createUuidV7();
      await seedMeter(orgId, {
        writes: 4,
        reads: 7,
        storageBytes: 1_000,
        signalTokens: 2,
      });

      const { meter, reached } = await store(orgId, 300);

      expect(meter?.toJSON()).toMatchObject({
        writes: 5,
        reads: 7,
        storageBytes: 1_300,
        signalTokens: 2,
      });
      expect(reached).toEqual([]);
    },
  );

  concurrentTest(
    "checks caps against the stored plan, not the default one",
    async () => {
      const orgId = createUuidV7();
      await usageMeterRepo.save(
        UsageMeter.rehydrate({
          orgId,
          period: PERIOD,
          planId: "unlimited",
          writes: WRITE_CAP,
          reads: 0,
          storageBytes: STORAGE_CAP,
          signalTokens: 0,
        }),
      );

      const { meter, reached, thrown } = await store(orgId, 300);

      expect(thrown).toBeNull();
      expect(meter?.planId).toBe("unlimited");
      expect(meter?.writes).toBe(WRITE_CAP + 1);
      expect(meter?.storageBytes).toBe(STORAGE_CAP + 300);
      expect(reached).toEqual([]);
    },
  );

  concurrentTest(
    "reaching the storage cap publishes UsageLimitReached",
    async () => {
      const orgId = createUuidV7();
      await seedMeter(orgId, { writes: 4, storageBytes: STORAGE_CAP - 300 });

      const { meter, reached } = await store(orgId, 300);

      expect(meter?.storageBytes).toBe(STORAGE_CAP);
      expect(reached).toEqual(["storage"]);
    },
  );

  concurrentTest(
    "bytes over the storage cap are left off and logged, the write is kept, and the storage limit is published",
    async () => {
      const orgId = createUuidV7();
      await seedMeter(orgId, { writes: 4, storageBytes: STORAGE_CAP - 10 });

      const { meter, reached, errors, thrown } = await store(orgId, 300);

      expect(thrown).toBeNull();
      expect(meter?.writes).toBe(5);
      expect(meter?.storageBytes).toBe(STORAGE_CAP - 10);
      expect(reached).toEqual(["storage"]);
      expect(errors).toHaveLength(1);
    },
  );

  concurrentTest(
    "a write over the write cap throws and nothing is recorded",
    async () => {
      const orgId = createUuidV7();
      await seedMeter(orgId, { writes: WRITE_CAP, storageBytes: 1_000 });

      const { meter, reached, thrown } = await store(orgId, 300);

      expect(thrown).toMatchObject({ code: "USAGE_LIMIT_EXCEEDED_WRITE" });
      expect(meter?.writes).toBe(WRITE_CAP);
      expect(meter?.storageBytes).toBe(1_000);
      expect(reached).toEqual([]);
    },
  );
});
