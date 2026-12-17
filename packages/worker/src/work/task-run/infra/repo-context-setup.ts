import { loadProjectConfig } from "../../../project/project-config/infra/fs-project-config-repo";
import type { HostGitAuth } from "../../../runtime/runtime-service/application/host-git-auth";
import type {
  ProjectWorkLogger,
  RepoContextLaunchInput,
} from "../contracts/process-project-work-types";
import type { RepoContextGit } from "./git-cli-repo-context";
import { rethrowBranchFailure } from "./classify-branch-failure";

/**
 * Put a fresh clone on a chat run's base branch at its pinned commit, as a
 * local branch (not detached) so the agent can `git checkout -b` and
 * `git push`. Pins the commit first when the run has none yet.
 *
 * The branch, first match wins: the server's `baseWorkBranch` (the branch a
 * follow-up continues, or the one the conversation pinned), the chat
 * config's rendered `git.baseBranch`, the `baseWorkBranch` of
 * `.scarn/scarn.jsonc` as read from the cloned default branch, else the
 * default. The worker's source branch and `SCARN_BASE_WORK_BRANCH` are
 * deliberately ignored: a chat is about the project's repo, not this
 * worker's checkout. The server keeps the first reported commit, so the
 * returned value wins over the one resolved here.
 */
export async function setUpRepoContext(input: {
  repoContextGit: RepoContextGit;
  workspacePath: string;
  /** The branch the fresh clone checked out: the remote's default branch. */
  resolvedBranch: string;
  /** The server's `baseWorkBranch` for the run; null when it has none. */
  baseWorkBranch: string | null;
  /** The chat config's rendered `git.baseBranch`; null when unset. */
  configuredBaseBranch: string | null;
  repoContext: RepoContextLaunchInput;
  logger?: ProjectWorkLogger | undefined;
  auth?: HostGitAuth | undefined;
}): Promise<{ branch: string; commit: string }> {
  const branch =
    input.baseWorkBranch?.trim() ||
    input.configuredBaseBranch?.trim() ||
    (await loadProjectConfig(input.workspacePath))?.baseWorkBranch?.trim() ||
    input.resolvedBranch;
  const commit =
    input.repoContext.baseCommit ??
    (await pinBaseCommit({
      repoContextGit: input.repoContextGit,
      workspacePath: input.workspacePath,
      branch,
      repoContext: input.repoContext,
      auth: input.auth,
    }));
  await input.repoContextGit.checkoutCommit({
    workspacePath: input.workspacePath,
    commit,
    branch,
    auth: input.auth,
  });
  input.logger?.log(
    "runtime",
    `checked out conversation branch ${branch} at ${commit}`,
  );
  return { branch, commit };
}

async function pinBaseCommit(input: {
  repoContextGit: RepoContextGit;
  workspacePath: string;
  branch: string;
  repoContext: RepoContextLaunchInput;
  auth: HostGitAuth | undefined;
}): Promise<string> {
  let resolved: string;
  try {
    resolved = await input.repoContextGit.resolveRemoteBranchCommit({
      workspacePath: input.workspacePath,
      branch: input.branch,
      auth: input.auth,
    });
  } catch (error) {
    rethrowBranchFailure(error, input.branch);
  }
  return await input.repoContext.pinBaseCommit({
    baseCommit: resolved,
    baseBranch: input.branch,
  });
}
