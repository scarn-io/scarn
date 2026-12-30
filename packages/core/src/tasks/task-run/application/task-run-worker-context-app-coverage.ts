import { parseGitHubRepo } from "@scarn/shared-core/git-url";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { findProjectGitHubInstallation } from "@scarn/core/integrations/github-installation/application/find-project-github-installation";
import type { GitHubInstallationRepo } from "@scarn/core/integrations/github-installation/application/github-installation-repo";
import { installationGrantsContents } from "@scarn/core/integrations/github-installation/contracts/github-installation-grants";
import type { ProjectIntegrationRepo } from "@scarn/core/integrations/project-integration/application/project-integration-repo";

export type AppCoverageDeps = {
  projectIntegrationRepo: Pick<ProjectIntegrationRepo, "listByProjectId">;
  githubInstallationRepo: Pick<GitHubInstallationRepo, "findByInstallationId">;
  /** The server can mint installation tokens (App id and private key set). */
  githubAppConfigured: boolean;
};

/**
 * Whether the run's git credentials can come from the project's GitHub App
 * (`repo.appCovered`, decision 15 of `docs/plans/github-app-repo-access.md`):
 * the server has the App configured, the project's own `github_app`
 * integration covers the project's repo, and its installation has been
 * granted Repository contents. Until an owner approves that permission this
 * is false, so a worker on `auto` keeps using its host's git credentials.
 */
export const projectAppCoversRepo = async (
  project: { id: UuidV7; gitUrl: string },
  deps: AppCoverageDeps,
): Promise<boolean> => {
  if (!deps.githubAppConfigured) return false;
  const repo = parseGitHubRepo(project.gitUrl);
  if (!repo) return false;
  const covering = await findProjectGitHubInstallation(
    { projectId: project.id, ...repo },
    deps,
  );
  if (!covering) return false;
  const installation = await deps.githubInstallationRepo.findByInstallationId(
    covering.installationId,
  );
  return installationGrantsContents(installation?.grants ?? null, "read");
};
