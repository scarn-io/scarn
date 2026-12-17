import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DomainEvent } from "@scarn/core/lib/domain-events/domain-event";

export const PROJECT_SECRET_REMOVED_DOMAIN_EVENT_TYPE =
  "project-secret.removed";

export type ProjectSecretRemovedDomainEventPayload = {
  projectId: UuidV7;
  /** The name nothing can read the secret by any more. */
  name: string;
  /** Who deleted or renamed it. */
  actorUserId: UuidV7;
};

/**
 * A project secret can no longer be read by `name`: it was deleted, or
 * renamed away from it. Published in the transaction that removed it.
 */
export class ProjectSecretRemovedDomainEvent implements DomainEvent<
  typeof PROJECT_SECRET_REMOVED_DOMAIN_EVENT_TYPE,
  ProjectSecretRemovedDomainEventPayload
> {
  readonly type = PROJECT_SECRET_REMOVED_DOMAIN_EVENT_TYPE;
  readonly occurredAt: Date;

  constructor(
    readonly payload: ProjectSecretRemovedDomainEventPayload,
    occurredAt = new Date(),
  ) {
    this.occurredAt = occurredAt;
  }
}
