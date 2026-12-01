import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { UsageMeter } from "@/billing/usage-meter/domain/usage-meter-entity";
import type { UsageMeterProps } from "@/billing/usage-meter/domain/usage-meter-entity";
import { DrizzleUsageMeterRepo } from "@/billing/usage-meter/infra/drizzle-usage-meter-repo";
import { getDb } from "@/lib/db";
import type {
  DomainEvent,
  DomainEventHandler,
} from "@/lib/domain-events/domain-event";
import { InMemoryDomainEventDispatcher } from "@/lib/domain-events/in-memory-domain-event-dispatcher";
import {
  USAGE_LIMIT_REACHED_DOMAIN_EVENT_TYPE,
  type UsageLimitReachedDomainEvent,
} from "@/billing/usage-meter/domain/usage-limit-reached.domain-event";
import type { Logger } from "@scarn/observability/logging";

export const NOW = new Date("2026-06-15T12:00:00.000Z");
export const PERIOD = "2026-06";

export const usageMeterRepo = new DrizzleUsageMeterRepo();

/** A dispatcher that records the kind of every `UsageLimitReached` published. */
export const limitReachedRecorder = () => {
  const reached: string[] = [];
  const dispatcher = new InMemoryDomainEventDispatcher();
  dispatcher.register(USAGE_LIMIT_REACHED_DOMAIN_EVENT_TYPE, {
    handle: (event: UsageLimitReachedDomainEvent) => {
      reached.push(event.payload.kind);
      return Promise.resolve();
    },
  });
  return { dispatcher, reached };
};

export const recordingLogger = () => {
  const warnings: unknown[][] = [];
  const errors: unknown[][] = [];
  const logger = {
    warn: (...args: unknown[]) => warnings.push(args),
    error: (...args: unknown[]) => errors.push(args),
  } as unknown as Logger;
  return { logger, warnings, errors };
};

/**
 * Runs `handler` on `event` in a savepoint of its own transaction, the way the
 * publishers do, and returns what it threw (or `null`) with the meter after
 * the transaction commits.
 */
export const handleInSavepoint = async <TEvent extends DomainEvent>(
  handler: DomainEventHandler<TEvent>,
  event: TEvent,
  orgId: UuidV7,
): Promise<{ thrown: unknown; meter: UsageMeter | null }> => {
  let thrown: unknown = null;
  await getDb().transaction(async (tx) => {
    try {
      await tx.transaction(async (savepoint) => {
        await handler.handle(event, { tx: savepoint });
      });
    } catch (error) {
      thrown = error;
    }
  });
  return { thrown, meter: await usageMeterRepo.loadForPeriod(orgId, PERIOD) };
};

export const seedMeter = async (
  orgId: UuidV7,
  counts: Partial<
    Pick<UsageMeterProps, "writes" | "reads" | "storageBytes" | "signalTokens">
  >,
): Promise<void> => {
  await usageMeterRepo.save(
    UsageMeter.rehydrate({
      orgId,
      period: PERIOD,
      planId: "free",
      writes: 0,
      reads: 0,
      storageBytes: 0,
      signalTokens: 0,
      ...counts,
    }),
  );
};
