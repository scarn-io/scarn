import {
  runGit,
  type GitRunner,
} from "../../../runtime/runtime-service/infra/run-git";
import {
  hostGitCommandEnv,
  type HostGitAuth,
} from "../../../runtime/runtime-service/application/host-git-auth";
import { RepoContextCommitUnavailableError } from "../application/repo-context-commit-unavailable-error";
import { rethrowCommitFailure } from "./classify-branch-failure";
import {
  decidePushedChatBranch,
  parseLsRemoteCommit,
  type PushedChatBranch,
} from "../application/decide-pushed-chat-branch";

/**
 * Git operations for runs on one exact commit: a chat run's repo context (its
 * base branch at that commit, and the branch the agent pushed by the end of
 * the run) and a `Repo.commit(sha)` step's detached checkout. Kept apart from
 * the branch helpers of `GitCommitPushService`, which manage Scarn-created
 * work branches.
 */
export type RepoContextGit = {
  /**
   * Fetches `refs/heads/<branch>` from `origin` and returns the full commit
   * it points at.
   */
  resolveRemoteBranchCommit(input: {
    workspacePath: string;
    branch: string;
    auth?: HostGitAuth | undefined;
  }): Promise<string>;
  /**
   * Fetches `commit` when the clone lacks it, checks out `branch` as a local
   * branch at it (tracking `origin/<branch>` when that exists), and verifies
   * `HEAD`. Throws {@link RepoContextCommitUnavailableError} on failure.
   */
  checkoutCommit(input: {
    workspacePath: string;
    commit: string;
    branch: string;
    auth?: HostGitAuth | undefined;
  }): Promise<void>;
  /**
   * Fetches `commit` when the clone lacks it, checks it out detached, moving
   * no branch, and verifies `HEAD`. Throws `CommitNotFoundError` when `origin`
   * says it has no such commit; any other git failure is thrown as it is.
   */
  checkoutDetachedCommit(input: {
    workspacePath: string;
    commit: string;
    auth?: HostGitAuth | undefined;
  }): Promise<void>;
  /**
   * The branch HEAD is on and its commit, when decision 6's rule holds
   * against `origin` (`decidePushedChatBranch`); null otherwise.
   */
  readPushedBranch(input: {
    workspacePath: string;
    baseBranch: string;
    auth?: HostGitAuth | undefined;
  }): Promise<PushedChatBranch | null>;
};

const FETCH_TIMEOUT_MS = 5 * 60_000;
const LOCAL_TIMEOUT_MS = 60_000;

// eslint-disable-next-line local/no-unknown-parameter-type -- narrows a caught value, not a real input boundary
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** {@link RepoContextGit} over the `git` CLI. */
export class GitCliRepoContext implements RepoContextGit {
  constructor(private readonly git: GitRunner = runGit) {}

  async resolveRemoteBranchCommit(input: {
    workspacePath: string;
    branch: string;
    auth?: HostGitAuth | undefined;
  }): Promise<string> {
    const remoteRef = `refs/remotes/origin/${input.branch}`;
    const env = await this.originEnv(input.workspacePath, input.auth);
    await this.git(
      [
        "-C",
        input.workspacePath,
        "fetch",
        "--no-tags",
        "origin",
        `+refs/heads/${input.branch}:${remoteRef}`,
      ],
      { label: `fetch ${input.branch}`, timeoutMs: FETCH_TIMEOUT_MS, env },
    );
    const commit = await this.git(
      [
        "-C",
        input.workspacePath,
        "rev-parse",
        "--verify",
        `${remoteRef}^{commit}`,
      ],
      { label: `rev-parse ${remoteRef}`, timeoutMs: LOCAL_TIMEOUT_MS },
    );
    return commit.trim();
  }

  async checkoutCommit(input: {
    workspacePath: string;
    commit: string;
    branch: string;
    auth?: HostGitAuth | undefined;
  }): Promise<void> {
    const { workspacePath, commit, branch } = input;
    try {
      const env = await this.originEnv(workspacePath, input.auth);
      await this.fetchMissingCommit(workspacePath, commit, env);
      await this.git(["-C", workspacePath, "checkout", "-B", branch, commit], {
        label: `checkout -B ${branch} ${commit}`,
        timeoutMs: LOCAL_TIMEOUT_MS,
      });
      await this.trackRemoteBranch(workspacePath, branch, env);
      await this.assertHeadIs(workspacePath, commit);
    } catch (error) {
      if (error instanceof RepoContextCommitUnavailableError) throw error;
      throw new RepoContextCommitUnavailableError(commit, errorMessage(error));
    }
  }

  async checkoutDetachedCommit(input: {
    workspacePath: string;
    commit: string;
    auth?: HostGitAuth | undefined;
  }): Promise<void> {
    const { workspacePath, commit } = input;
    const env = await this.originEnv(workspacePath, input.auth);
    try {
      await this.fetchMissingCommit(workspacePath, commit, env);
    } catch (error) {
      rethrowCommitFailure(error, commit);
    }
    await this.git(["-C", workspacePath, "checkout", "--detach", commit], {
      label: `checkout --detach ${commit}`,
      timeoutMs: LOCAL_TIMEOUT_MS,
    });
    await this.assertHeadIs(workspacePath, commit);
  }

  async readPushedBranch(input: {
    workspacePath: string;
    baseBranch: string;
    auth?: HostGitAuth | undefined;
  }): Promise<PushedChatBranch | null> {
    const local = (args: string[], label: string) =>
      this.git(["-C", input.workspacePath, ...args], {
        label,
        timeoutMs: LOCAL_TIMEOUT_MS,
      });
    const headRef = (
      await local(["rev-parse", "--abbrev-ref", "HEAD"], "rev-parse HEAD ref")
    ).trim();
    if (headRef === "HEAD" || headRef === input.baseBranch) return null;
    const headCommit = await local(["rev-parse", "HEAD"], "rev-parse HEAD");
    const env = await this.originEnv(input.workspacePath, input.auth);
    const listed = await this.git(
      [
        "-C",
        input.workspacePath,
        "ls-remote",
        "origin",
        `refs/heads/${headRef}`,
      ],
      { label: `ls-remote ${headRef}`, timeoutMs: FETCH_TIMEOUT_MS, env },
    );
    return decidePushedChatBranch({
      headRef,
      headCommit,
      baseBranch: input.baseBranch,
      remoteCommit: parseLsRemoteCommit(listed, headRef),
    });
  }

  /** Read credentials for `origin`, resolved from the clone's own remote URL. */
  private async originEnv(
    workspacePath: string,
    auth: HostGitAuth | undefined,
  ): Promise<Readonly<Record<string, string>>> {
    if (auth === undefined || auth.mode === "none") return {};
    const url = await this.git(
      ["-C", workspacePath, "config", "--get", "remote.origin.url"],
      { label: "config remote.origin.url", timeoutMs: LOCAL_TIMEOUT_MS },
    );
    return hostGitCommandEnv(auth, url.trim(), "read");
  }

  private async trackRemoteBranch(
    workspacePath: string,
    branch: string,
    env: Readonly<Record<string, string>>,
  ): Promise<void> {
    try {
      await this.git(
        [
          "-C",
          workspacePath,
          "fetch",
          "--no-tags",
          "origin",
          `+refs/heads/${branch}:refs/remotes/origin/${branch}`,
        ],
        { label: `fetch ${branch}`, timeoutMs: FETCH_TIMEOUT_MS, env },
      );
    } catch {
      return;
    }
    await this.git(
      [
        "-C",
        workspacePath,
        "branch",
        `--set-upstream-to=origin/${branch}`,
        branch,
      ],
      { label: `set upstream ${branch}`, timeoutMs: LOCAL_TIMEOUT_MS },
    );
  }

  private async fetchMissingCommit(
    workspacePath: string,
    commit: string,
    env: Readonly<Record<string, string>>,
  ): Promise<void> {
    if (await this.hasCommit(workspacePath, commit)) return;
    await this.git(
      ["-C", workspacePath, "fetch", "--no-tags", "origin", commit],
      { label: `fetch ${commit}`, timeoutMs: FETCH_TIMEOUT_MS, env },
    );
  }

  private async assertHeadIs(
    workspacePath: string,
    commit: string,
  ): Promise<void> {
    const head = (
      await this.git(["-C", workspacePath, "rev-parse", "HEAD"], {
        label: "rev-parse HEAD",
        timeoutMs: LOCAL_TIMEOUT_MS,
      })
    ).trim();
    if (head !== commit) {
      throw new Error(`HEAD is ${head} after checking out ${commit}`);
    }
  }

  private async hasCommit(
    workspacePath: string,
    commit: string,
  ): Promise<boolean> {
    try {
      await this.git(
        ["-C", workspacePath, "cat-file", "-e", `${commit}^{commit}`],
        { label: `cat-file ${commit}`, timeoutMs: LOCAL_TIMEOUT_MS },
      );
      return true;
    } catch {
      return false;
    }
  }
}
