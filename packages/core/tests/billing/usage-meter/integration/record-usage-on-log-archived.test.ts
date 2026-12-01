import { describe, expect } from "bun:test";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { PLAN_LIMITS_CONFIG } from "@/billing/plan/domain/plan-limits";
import { RecordUsageOnLogArchived } from "@/billing/usage-meter/application/record-usage-on-log-archived";
import { UsageMeter } from "@/billing/usage-meter/domain/usage-meter-entity";
import { DrizzleUsageMeterRepo } from "@/billing/usage-meter/infra/drizzle-usage-meter-repo";
import { getDb } from "@/lib/db";
import { InMemoryDomainEventDispatcher } from "@/lib/domain-events/in-memory-domain-event-dispatcher";
import { LogArchivedDomainEvent } from "@/tasks/task-log/domain/log-archived.domain-event";
import {
  USAGE_LIMIT_REACHED_DOMAIN_EVENT_TYPE,
  type UsageLimitReachedDomainEvent,
} from "@/billing/usage-meter/domain/usage-limit-reached.domain-event";
import { concurrentTest, fixedTimeProvider } from "tests/utils";

const NOW = new Date("2026-06-15T12:00:00.000Z");
const PERIOD = "2026-06";
const CAP = PLAN_LIMITS_CONFIG.free.maxStorageBytes;

/**
 * `RecordUsageOnLogArchived` against the real meter table: the write and the
 * archive's bytes land in one statement, and bytes that would go over the
 * storage cap are taken back off while the write stays.
 */
describe("RecordUsageOnLogArchived", () => {
  const repo = new DrizzleUsageMeterRepo();

  const archive = async (orgId: UuidV7, sizeBytes: number) => {
    const reached: string[] = [];
    const dispatcher = new InMemoryDomainEventDispatcher();
    dispatcher.register(USAGE_LIMIT_REACHED_DOMAIN_EVENT_TYPE, {
      handle: (event: UsageLimitReachedDomainEvent) => {
        reached.push(event.payload.kind);
        return Promise.resolve();
      },
    });
    const handler = new RecordUsageOnLogArchived({
      usageMeterRepo: repo,
      timeProvider: fixedTimeProvider(NOW),
      domainEventDispatcher: dispatcher,
    });
    await getDb().transaction(async (tx) => {
      await handler.handle(
        new LogArchivedDomainEvent({
          orgId,
          projectId: createUuidV7(),
          taskRunId: createUuidV7(),
          sizeBytes,
        }),
        { tx },
      );
    });
    return { reached, meter: await repo.loadForPeriod(orgId, PERIOD) };
  };

  const seed = async (orgId: UuidV7, storageBytes: number) => {
    await repo.save(
      UsageMeter.rehydrate({
        orgId,
        period: PERIOD,
        planId: "free",
        writes: 4,
        reads: 0,
        storageBytes,
        signalTokens: 0,
      }),
    );
  };

  concurrentTest(
    "starts the period's meter with one write and the archive's bytes",
    async () => {
      const orgId = createUuidV7();

      const { meter } = await archive(orgId, 300);

      expect(meter?.writes).toBe(1);
      expect(meter?.storageBytes).toBe(300);
    },
  );

  concurrentTest(
    "adds one write and the bytes to an existing meter",
    async () => {
      const orgId = createUuidV7();
      await seed(orgId, 1_000);

      const { meter, reached } = await archive(orgId, 300);

      expect(meter?.writes).toBe(5);
      expect(meter?.storageBytes).toBe(1_300);
      expect(reached).toEqual([]);
    },
  );

  concurrentTest(
    "reaching the storage cap publishes UsageLimitReached",
    async () => {
      const orgId = createUuidV7();
      await seed(orgId, CAP - 300);

      const { meter, reached } = await archive(orgId, 300);

      expect(meter?.storageBytes).toBe(CAP);
      expect(reached).toEqual(["storage"]);
    },
  );

  concurrentTest(
    "bytes over the storage cap are left off, and the write is still recorded",
    async () => {
      const orgId = createUuidV7();
      await seed(orgId, CAP - 10);

      const { meter, reached } = await archive(orgId, 300);

      expect(meter?.writes).toBe(5);
      expect(meter?.storageBytes).toBe(CAP - 10);
      expect(reached).toEqual([]);
    },
  );
});
