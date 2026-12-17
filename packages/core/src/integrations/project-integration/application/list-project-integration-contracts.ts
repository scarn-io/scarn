import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { GitHubInstallationRepo } from "@scarn/core/integrations/github-installation/application/github-installation-repo";
import type { SlackThreadRepo } from "@scarn/core/integrations/slack-events/application/slack-thread-repo";
import type { SlackInstallationRepo } from "@scarn/core/integrations/slack-installation/application/slack-installation-repo";
import { isSlackIntegration } from "../domain/project-integration-entity";
import type { ProjectIntegrationContract } from "../contracts/project-integration-contracts";
import { projectIntegrationEntityToContract } from "./project-integration-contract-mapper";
import type { ProjectIntegrationRepo } from "./project-integration-repo";

/**
 * A project's integrations as the API lists them, with what each contract
 * reads beyond the integration: a Slack integration's installation and
 * whether a mention has started a thread, a GitHub App integration's
 * installation (read once per installation) for its contents permission.
 */
export const listProjectIntegrationContracts = async (
  projectId: UuidV7,
  deps: {
    projectIntegrationRepo: Pick<ProjectIntegrationRepo, "listByProjectId">;
    slackInstallationRepo: Pick<SlackInstallationRepo, "findByIds">;
    slackThreadRepo: Pick<SlackThreadRepo, "listIntegrationIdsWithThreads">;
    githubInstallationRepo: Pick<GitHubInstallationRepo, "findByInstallationId">;
    now: Date;
  },
): Promise<ProjectIntegrationContract[]> => {
  const integrations =
    await deps.projectIntegrationRepo.listByProjectId(projectId);
  const slackIntegrations = integrations.filter(isSlackIntegration);
  const githubInstallationIds = [
    ...new Set(
      integrations.flatMap((integration) =>
        integration.kind === "github_app" ? [integration.installationId] : [],
      ),
    ),
  ];
  const [slackInstallations, withThreads, githubInstallations] =
    await Promise.all([
      deps.slackInstallationRepo.findByIds(
        slackIntegrations.map((integration) =>
          parseUuidV7(integration.installationRef),
        ),
      ),
      deps.slackThreadRepo.listIntegrationIdsWithThreads(
        slackIntegrations.map((integration) => integration.id),
      ),
      Promise.all(
        githubInstallationIds.map(
          async (installationId) =>
            [
              installationId,
              await deps.githubInstallationRepo.findByInstallationId(
                installationId,
              ),
            ] as const,
        ),
      ),
    ]);
  const slackById = new Map(
    slackInstallations.map((installation) => [
      installation.id as string,
      installation,
    ]),
  );
  const githubById = new Map(githubInstallations);
  return integrations.map((integration) =>
    projectIntegrationEntityToContract(
      integration,
      deps.now,
      {
        installation: isSlackIntegration(integration)
          ? (slackById.get(integration.installationRef) ?? null)
          : null,
        firstMentionAccepted: withThreads.has(integration.id),
      },
      integration.kind === "github_app"
        ? {
            githubInstallation:
              githubById.get(integration.installationId) ?? null,
          }
        : {},
    ),
  );
};
