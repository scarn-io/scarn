import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DomainEvent } from "@scarn/core/lib/domain-events/domain-event";

export const PROJECT_FILE_WRITTEN_DOMAIN_EVENT_TYPE = "project-file.written";

export type ProjectFileWrittenDomainEventPayload = {
  orgId: UuidV7;
  projectId: UuidV7;
  fileId: UuidV7;
  path: string;
  revision: number;
  sizeBytes: number;
  /** The new size less the replaced file's, or the whole size for a new file. */
  sizeDeltaBytes: number;
  contentType: string;
  created: boolean;
  updatedByUserId: UuidV7 | null;
  updatedByTaskRunId: UuidV7 | null;
};

export class ProjectFileWrittenDomainEvent implements DomainEvent<
  typeof PROJECT_FILE_WRITTEN_DOMAIN_EVENT_TYPE,
  ProjectFileWrittenDomainEventPayload
> {
  readonly type = PROJECT_FILE_WRITTEN_DOMAIN_EVENT_TYPE;
  readonly occurredAt: Date;

  constructor(
    readonly payload: ProjectFileWrittenDomainEventPayload,
    occurredAt = new Date(),
  ) {
    this.occurredAt = occurredAt;
  }
}
