import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DomainEvent } from "@scarn/core/lib/domain-events/domain-event";

export const PROJECT_FILE_DELETED_DOMAIN_EVENT_TYPE = "project-file.deleted";

export type ProjectFileDeletedDomainEventPayload = {
  orgId: UuidV7;
  projectId: UuidV7;
  fileId: UuidV7;
  path: string;
  sizeBytes: number;
  deletedByUserId: UuidV7 | null;
  deletedByTaskRunId: UuidV7 | null;
};

export class ProjectFileDeletedDomainEvent implements DomainEvent<
  typeof PROJECT_FILE_DELETED_DOMAIN_EVENT_TYPE,
  ProjectFileDeletedDomainEventPayload
> {
  readonly type = PROJECT_FILE_DELETED_DOMAIN_EVENT_TYPE;
  readonly occurredAt: Date;

  constructor(
    readonly payload: ProjectFileDeletedDomainEventPayload,
    occurredAt = new Date(),
  ) {
    this.occurredAt = occurredAt;
  }
}
