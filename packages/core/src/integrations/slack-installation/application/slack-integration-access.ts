import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { CoreError, ResourceNotFoundError } from "@scarn/core/lib/errors";
import type { ProjectIntegrationRepo } from "@scarn/core/integrations/project-integration/application/project-integration-repo";
import {
  isSlackIntegration,
  type SlackProjectIntegration,
} from "@scarn/core/integrations/project-integration/domain/project-integration-entity";
import type { SlackInstallationEntity } from "../domain/slack-installation-entity";
import type { SlackInstallationRepo } from "./slack-installation-repo";

/** The project's Slack integration `integrationId`, or a 404 (also for another kind). */
export const loadProjectSlackIntegration = async (
  { projectId, integrationId }: { projectId: UuidV7; integrationId: UuidV7 },
  projectIntegrationRepo: Pick<ProjectIntegrationRepo, "findById">,
  dbExecutor?: DbExecutor,
): Promise<SlackProjectIntegration> => {
  const integration = await projectIntegrationRepo.findById(
    integrationId,
    dbExecutor,
  );
  if (
    !integration ||
    integration.projectId !== projectId ||
    !isSlackIntegration(integration)
  ) {
    throw new ResourceNotFoundError("Slack integration", integrationId);
  }
  return integration;
};

/** The integration's installation when it can still call Slack, else a 409. */
export const loadActiveSlackInstallation = async (
  integration: SlackProjectIntegration,
  slackInstallationRepo: Pick<SlackInstallationRepo, "findById">,
): Promise<SlackInstallationEntity> => {
  const installation = await slackInstallationRepo.findById(
    integration.installationRef as UuidV7,
  );
  if (!installation?.isActive) {
    throw new CoreError({
      code: "SLACK_INSTALLATION_REVOKED",
      message: "Scarn was removed from the Slack workspace; add it again.",
      status: 409,
    });
  }
  return installation;
};
