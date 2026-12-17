import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { ProjectIntegrationRepo } from "../../project-integration/application/project-integration-repo";
import type { GitHubRepoRef } from "./find-covering-github-installation";

export type ProjectGitHubInstallation = {
  integrationId: UuidV7;
  installationId: string;
  repo: { id: number; fullName: string };
};

/**
 * The project's own `github_app` integration whose scope covers `owner/name`,
 * matched case-insensitively on the scope's stored `fullName`. Only the
 * project's integrations are considered, never an installation some user
 * owns, so a run's credential always comes from the project's App. Null when
 * no integration of the project covers the repo.
 */
export const findProjectGitHubInstallation = async (
  input: { projectId: UuidV7 } & GitHubRepoRef,
  deps: {
    projectIntegrationRepo: Pick<ProjectIntegrationRepo, "listByProjectId">;
  },
  dbExecutor?: DbExecutor,
): Promise<ProjectGitHubInstallation | null> => {
  const wanted = `${input.owner}/${input.name}`.toLowerCase();
  const integrations = await deps.projectIntegrationRepo.listByProjectId(
    input.projectId,
    dbExecutor,
  );
  for (const integration of integrations) {
    if (integration.kind !== "github_app") continue;
    const repo = integration.scope.repos.find(
      (candidate) => candidate.fullName.toLowerCase() === wanted,
    );
    if (repo) {
      return {
        integrationId: integration.id,
        installationId: integration.installationId,
        repo: { id: repo.id, fullName: repo.fullName },
      };
    }
  }
  return null;
};
