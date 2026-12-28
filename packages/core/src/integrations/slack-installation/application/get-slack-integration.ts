import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { AutomationRepo } from "@scarn/core/pipeline-definitions/automation/application/automation-repo";
import { listSlackMentionAutomations } from "@scarn/core/pipeline-definitions/automation/application/slack-mention-checks";
import type { ProjectIntegrationRepo } from "@scarn/core/integrations/project-integration/application/project-integration-repo";
import { slackIntegrationToContract } from "@scarn/core/integrations/project-integration/application/project-integration-contract-mapper";
import type { SlackIntegrationDetail } from "@scarn/core/integrations/project-integration/contracts/slack-integration-contracts";
import type { SlackProjectIntegration } from "@scarn/core/integrations/project-integration/domain/project-integration-entity";
import type { InboundEventRepo } from "@scarn/core/integrations/inbound-events/application/inbound-event-repo";
import type { SlackInstallationRepo } from "./slack-installation-repo";
import { loadProjectSlackIntegration } from "./slack-integration-access";

export type SlackIntegrationDetailDeps = {
  timeProvider: TimeProvider;
  automationRepo: Pick<AutomationRepo, "listByProjectId">;
  slackInstallationRepo: Pick<SlackInstallationRepo, "findById">;
  inboundEventRepo: Pick<InboundEventRepo, "listProjectIdsWithStartedDispatch">;
};

/**
 * The integration's contract with its installation and the project's
 * automations that handle mentions.
 */
export const toSlackIntegrationDetail = async (
  integration: SlackProjectIntegration,
  deps: SlackIntegrationDetailDeps,
): Promise<SlackIntegrationDetail> => {
  const [installation, handlingAutomations, mentionStarted] = await Promise.all(
    [
      deps.slackInstallationRepo.findById(
        integration.installationRef as UuidV7,
      ),
      listSlackMentionAutomations(integration.projectId, deps.automationRepo),
      deps.inboundEventRepo.listProjectIdsWithStartedDispatch("slack", [
        integration.projectId,
      ]),
    ],
  );
  return {
    integration: slackIntegrationToContract(
      integration,
      deps.timeProvider.now(),
      {
        installation,
        firstMentionAccepted: mentionStarted.has(integration.projectId),
      },
    ),
    handlingAutomations,
  };
};

export type GetSlackIntegrationDeps = SlackIntegrationDetailDeps & {
  userAuthz: UserAuthorizationService;
  projectIntegrationRepo: Pick<ProjectIntegrationRepo, "findById">;
};

/**
 * `GET /projects/:projectId/integrations/:integrationId/slack`: the
 * integration with its linked workspace and the automations that handle
 * its mentions. Requires `integrations:read`.
 */
export const getSlackIntegration = async (
  { projectId, integrationId }: { projectId: UuidV7; integrationId: UuidV7 },
  deps: GetSlackIntegrationDeps,
): Promise<SlackIntegrationDetail> => {
  await deps.userAuthz.requireProjectPermission({
    projectId,
    permission: "integrations:read",
  });
  const integration = await loadProjectSlackIntegration(
    { projectId, integrationId },
    deps.projectIntegrationRepo,
  );
  return await toSlackIntegrationDetail(integration, deps);
};
