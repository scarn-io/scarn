import { isSameGitRepo } from "@scarn/shared-core/git-url";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  CoreError,
  CoreValidationError,
  ResourceNotFoundError,
} from "@scarn/core/lib/errors";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { GitHubAppCredentials } from "@scarn/core/integrations/github-ingest/application/resolve-github-access-token";
import { findProjectGitHubInstallation } from "@scarn/core/integrations/github-installation/application/find-project-github-installation";
import type { GitHubInstallationRepo } from "@scarn/core/integrations/github-installation/application/github-installation-repo";
import {
  installationGrantsContents,
  type GitHubContentsAccess,
} from "@scarn/core/integrations/github-installation/contracts/github-installation-grants";
import {
  GitHubInstallationTokenError,
  mintGitHubInstallationToken,
} from "@scarn/core/integrations/github-installation/infra/mint-installation-token";
import type { ProjectIntegrationRepo } from "@scarn/core/integrations/project-integration/application/project-integration-repo";
import { userMayWriteCode } from "@scarn/core/projects/project/application/code-write";
import type { ProjectRepo } from "@scarn/core/projects/project/application/project-repo";
import { holdsRepoWrite } from "@scarn/core/tasks/task/domain/grants";
import { getTaskRunInputSchema } from "../contracts/task-run-contracts";
import {
  issueTaskRunGitCredentialInputSchema,
  parseGitHubCredentialTarget,
  type IssueTaskRunGitCredentialInput,
  type TaskRunGitCredentialContract,
} from "../contracts/task-run-git-credential-contracts";
import {
  assertClaimOwnership,
  requireClaimingUserProjectPermission,
  type ClaimingUserDeps,
} from "./task-run-claim-helpers";
import type { TaskRunRepo } from "./task-run-repo";

export type IssueTaskRunGitCredentialDeps = ClaimingUserDeps & {
  taskRunRepo: Pick<TaskRunRepo, "loadWorkItemAccess">;
  projectRepo: Pick<ProjectRepo, "load" | "loadAccess">;
  projectIntegrationRepo: Pick<ProjectIntegrationRepo, "listByProjectId">;
  githubInstallationRepo: Pick<GitHubInstallationRepo, "findByInstallationId">;
  /** The Scarn GitHub App's credentials; null when the App isn't configured. */
  githubApp: GitHubAppCredentials | null;
  timeProvider: TimeProvider;
  fetchImpl?: typeof fetch | undefined;
  dbExecutor?: DbExecutor | undefined;
};

const repoNotCovered = (fullName: string): CoreError =>
  new CoreError({
    code: "GIT_CREDENTIAL_REPO_NOT_COVERED",
    message: `The project's GitHub App integration doesn't cover ${fullName}`,
    status: 404,
    meta: { repo: fullName },
  });

const writeNotAllowed = (message: string, fullName: string): CoreError =>
  new CoreError({
    code: "GIT_CREDENTIAL_WRITE_NOT_ALLOWED",
    message,
    status: 403,
    meta: { repo: fullName },
  });

const appPermissionMissing = (access: GitHubContentsAccess): CoreError =>
  new CoreError({
    code: "GIT_CREDENTIAL_APP_PERMISSION_MISSING",
    message: `The project's GitHub App installation hasn't been granted Repository contents (${access}). An owner of the GitHub account must approve the App's updated permissions.`,
    status: 409,
    meta: { permission: "contents", access },
  });

/**
 * A GitHub App installation token for one repo, for a claimed run's git
 * (decision 13 of `docs/plans/github-app-repo-access.md`). The installation
 * is always the project's own `github_app` integration's, never one a user
 * owns. The token reaches only the requested repo and carries only
 * `contents`: `write` for the project's own repo when the Task holds the repo
 * grant and its claimer still holds `code:write` (both checked on every
 * request), `read` otherwise. The token is never logged.
 */
export const issueTaskRunGitCredential = async (
  taskRunIdInput: string,
  input: IssueTaskRunGitCredentialInput,
  deps: IssueTaskRunGitCredentialDeps,
): Promise<TaskRunGitCredentialContract> => {
  const taskRunId = getTaskRunInputSchema.parse(taskRunIdInput);
  const parsed = issueTaskRunGitCredentialInputSchema.parse(input);
  const db = deps.dbExecutor;

  const access = await deps.taskRunRepo.loadWorkItemAccess(taskRunId, db);
  if (!access) {
    throw new ResourceNotFoundError("Task", taskRunId);
  }
  const { run, task } = access;
  assertClaimOwnership(run, parsed.claimToken, deps.timeProvider.now());
  await requireClaimingUserProjectPermission(run, "executions:write", deps, db);

  const target = parseGitHubCredentialTarget(parsed);
  if (!target) {
    throw new CoreValidationError(
      "Git credentials are issued only for github.com/<owner>/<name> repositories",
      "GIT_CREDENTIAL_HOST_UNSUPPORTED",
      { host: parsed.host },
    );
  }
  const requested = `${target.owner}/${target.name}`;

  const covering = await findProjectGitHubInstallation(
    { projectId: run.projectId, ...target },
    deps,
    db,
  );
  if (!covering) {
    throw repoNotCovered(requested);
  }

  if (parsed.access === "write") {
    const project = await deps.projectRepo.load(run.projectId, db);
    if (!project) {
      throw new ResourceNotFoundError("Project", run.projectId);
    }
    if (!isSameGitRepo(project.gitUrl, `https://github.com/${requested}`)) {
      throw writeNotAllowed(
        `Only the project's own repo can be written to; ${requested} is read-only for this run`,
        requested,
      );
    }
    if (!holdsRepoWrite(task.grants)) {
      throw writeNotAllowed(
        "This Task doesn't hold the repo grant, so it can't push",
        requested,
      );
    }
    if (
      !run.claimedByUserId ||
      !(await userMayWriteCode(
        run.projectId,
        run.claimedByUserId,
        deps,
        db ?? getDb(),
      ))
    ) {
      throw writeNotAllowed(
        "The user who claimed this run doesn't hold the code:write permission on its project",
        requested,
      );
    }
  }

  const installation = await deps.githubInstallationRepo.findByInstallationId(
    covering.installationId,
    db,
  );
  if (
    !installationGrantsContents(installation?.grants ?? null, parsed.access)
  ) {
    throw appPermissionMissing(parsed.access);
  }

  if (!deps.githubApp) {
    throw new CoreError({
      code: "GITHUB_APP_NOT_CONFIGURED",
      message: "GitHub App not configured",
      status: 400,
    });
  }

  try {
    const token = await mintGitHubInstallationToken({
      appId: deps.githubApp.appId,
      privateKey: deps.githubApp.privateKey,
      installationId: covering.installationId,
      repositoryIds: [covering.repo.id],
      permissions: { contents: parsed.access },
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
    });
    return {
      username: "x-access-token",
      password: token.token,
      expiresAt: token.expiresAt.toISOString(),
    };
  } catch (error) {
    if (error instanceof GitHubInstallationTokenError) {
      if (error.status === 422) {
        throw appPermissionMissing(parsed.access);
      }
      throw new CoreError({
        code: "GITHUB_REQUEST_FAILED",
        message: error.message,
        status: 502,
      });
    }
    throw error;
  }
};
