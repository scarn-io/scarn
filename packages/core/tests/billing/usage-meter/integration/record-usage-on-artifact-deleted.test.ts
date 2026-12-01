import { describe, expect } from "bun:test";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { RecordUsageOnArtifactDeleted } from "@/billing/usage-meter/application/record-usage-on-artifact-deleted";
import { ArtifactDeletedDomainEvent } from "@/tasks/task-artifact/domain/artifact-deleted.domain-event";
import { concurrentTest, fixedTimeProvider } from "tests/utils";
import {
  NOW,
  PERIOD,
  handleInSavepoint,
  seedMeter,
  usageMeterRepo,
} from "./usage-meter-test-utils";

/**
 * `RecordUsageOnArtifactDeleted` against the real meter table: the deleted
 * artifact's bytes come off the meter in one statement, floored at 0.
 */
describe("RecordUsageOnArtifactDeleted", () => {
  const remove = async (orgId: UuidV7, sizeBytes: number) =>
    await handleInSavepoint(
      new RecordUsageOnArtifactDeleted({
        usageMeterRepo,
        timeProvider: fixedTimeProvider(NOW),
      }),
      new ArtifactDeletedDomainEvent({
        orgId,
        projectId: createUuidV7(),
        taskRunId: createUuidV7(),
        artifactId: createUuidV7(),
        sizeBytes,
      }),
      orgId,
    );

  concurrentTest(
    "takes the artifact's bytes off, leaving other counters",
    async () => {
      const orgId = createUuidV7();
      await seedMeter(orgId, { writes: 3, reads: 2, storageBytes: 10_000 });

      const { meter } = await remove(orgId, 4096);

      expect(meter?.toJSON()).toMatchObject({
        writes: 3,
        reads: 2,
        storageBytes: 10_000 - 4096,
      });
    },
  );

  concurrentTest(
    "floors at 0 when the artifact is larger than the stored total",
    async () => {
      const orgId = createUuidV7();
      await seedMeter(orgId, { storageBytes: 1024 });

      const { meter } = await remove(orgId, 4096);

      expect(meter?.storageBytes).toBe(0);
    },
  );

  concurrentTest(
    "starts a zeroed meter for the period when there is none",
    async () => {
      const orgId = createUuidV7();

      const { meter } = await remove(orgId, 2048);

      expect(meter?.toJSON()).toMatchObject({
        period: PERIOD,
        planId: "free",
        writes: 0,
        storageBytes: 0,
      });
    },
  );
});
