import { CoreValidationError } from "@scarn/core/lib/errors";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type {
  IssueTrackerProjectIntegration,
  ProjectIntegrationEntity,
} from "../domain/project-integration-entity";
import type { ProjectIntegrationRepo } from "./project-integration-repo";

const requireIssueTracker = (
  integration: ProjectIntegrationEntity | null,
): IssueTrackerProjectIntegration => {
  if (!integration) {
    throw new CoreValidationError(
      "Project integration not found",
      "PROJECT_INTEGRATION_NOT_FOUND",
    );
  }
  if (integration.category !== "issue_tracker") {
    throw new CoreValidationError(
      `A ${integration.kind} integration does not sync`,
      "PROJECT_INTEGRATION_NOT_SYNCABLE",
    );
  }
  return integration;
};

export const markProjectIntegrationSynced = async (
  id: UuidV7,
  syncedAt: Date,
  repo: ProjectIntegrationRepo,
): Promise<IssueTrackerProjectIntegration> => {
  const existing = requireIssueTracker(await repo.findById(id));
  return requireIssueTracker(
    await repo.save(existing.withSyncSuccess(syncedAt)),
  );
};

export const markProjectIntegrationError = async (
  id: UuidV7,
  message: string,
  occurredAt: Date,
  repo: ProjectIntegrationRepo,
): Promise<IssueTrackerProjectIntegration> => {
  const existing = requireIssueTracker(await repo.findById(id));
  return requireIssueTracker(
    await repo.save(existing.withSyncError(message, occurredAt)),
  );
};
