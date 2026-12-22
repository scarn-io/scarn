import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DomainEvent } from "@scarn/core/lib/domain-events/domain-event";

export const PROJECT_FILE_MOVED_DOMAIN_EVENT_TYPE = "project-file.moved";

export type ProjectFileMovedDomainEventPayload = {
  orgId: UuidV7;
  projectId: UuidV7;
  fileId: UuidV7;
  fromPath: string;
  toPath: string;
  movedByUserId: UuidV7 | null;
  movedByTaskRunId: UuidV7 | null;
};

export class ProjectFileMovedDomainEvent implements DomainEvent<
  typeof PROJECT_FILE_MOVED_DOMAIN_EVENT_TYPE,
  ProjectFileMovedDomainEventPayload
> {
  readonly type = PROJECT_FILE_MOVED_DOMAIN_EVENT_TYPE;
  readonly occurredAt: Date;

  constructor(
    readonly payload: ProjectFileMovedDomainEventPayload,
    occurredAt = new Date(),
  ) {
    this.occurredAt = occurredAt;
  }
}
