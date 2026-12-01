import { defaultPlanId } from "@scarn/core/billing/plan/application/default-plan-id";
import type {
  DomainEventHandler,
  DomainEventHandlerContext,
} from "@scarn/core/lib/domain-events/domain-event";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { ArtifactDeletedDomainEvent } from "@scarn/core/tasks/task-artifact/domain/artifact-deleted.domain-event";
import { currentBillingPeriod } from "../domain/billing-period";
import type { UsageMeterRepo } from "./usage-meter-repo";

export type RecordUsageOnArtifactDeletedDeps = {
  usageMeterRepo: UsageMeterRepo;
  timeProvider: TimeProvider;
};

/**
 * Billing-reversal counterpart to {@link RecordUsageOnArtifactStored}. Reacts
 * to {@link ArtifactDeletedDomainEvent} and decrements the org's monthly
 * {@link UsageMeter} storage total by the deleted artifact's size.
 *
 * The decrement is one statement (`addUsage`); like a negative
 * {@link UsageMeter.recordBytes} the stored total floors at 0 and it never
 * throws, so there is no cap-guard/catch branch here.
 */
export class RecordUsageOnArtifactDeleted implements DomainEventHandler<ArtifactDeletedDomainEvent> {
  constructor(private readonly deps: RecordUsageOnArtifactDeletedDeps) {}

  async handle(
    event: ArtifactDeletedDomainEvent,
    context: DomainEventHandlerContext,
  ): Promise<void> {
    const period = currentBillingPeriod(this.deps.timeProvider.now());
    await this.deps.usageMeterRepo.addUsage(
      event.payload.orgId,
      period,
      defaultPlanId(),
      { storageBytes: -event.payload.sizeBytes },
      context.tx,
    );
  }
}
