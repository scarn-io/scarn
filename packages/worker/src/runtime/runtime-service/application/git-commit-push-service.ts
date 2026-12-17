import type { HostGitAuth } from "./host-git-auth";

export type CheckoutBaseInput = {
  workspacePath: string;
  /** The previous step's work branch to base this step off of. */
  baseWorkBranch: string;
  /** Read credentials for the fetch; machine credentials when omitted. */
  auth?: HostGitAuth | undefined;
};

export type CreateBranchInput = {
  workspacePath: string;
  branchName: string;
};

export type CommitAllInput = {
  workspacePath: string;
  message: string;
  /**
   * Repo-relative paths that must never be committed (Scarn runtime files).
   * Applied as git pathspec excludes and, when tracked+modified, restored
   * before commit so they cannot sneak in.
   */
  excludePaths: readonly string[];
};

export type CommitAllResult = {
  /** False when there was nothing to commit (a no-op, treated as success). */
  committed: boolean;
};

export type PushInput = {
  workspacePath: string;
  branchName: string;
  /** Write credentials for `origin`; machine credentials when omitted. */
  auth?: HostGitAuth | undefined;
};

export type SubmoduleHasChangesInput = {
  /** The superproject workspace root (bind-mounted on the host). */
  workspacePath: string;
  /** Repo-relative path to the submodule working tree. */
  submodulePath: string;
};

export type CommitSubmoduleInput = {
  workspacePath: string;
  submodulePath: string;
  /** The step work branch to create inside the submodule (same name as super). */
  branchName: string;
  message: string;
};

export type CommitSubmoduleResult = {
  /** False when there was nothing to commit (a no-op, treated as success). */
  committed: boolean;
  /** Always true when `commitInSubmodule` runs (branch is created up front). */
  branchCreated: boolean;
};

export type PushSubmoduleInput = {
  workspacePath: string;
  submodulePath: string;
  branchName: string;
  /**
   * Under `project`, a submodule the project's GitHub App covers (or any
   * submodule with an explicit `project` setting) is refused with a
   * `SubmoduleWriteUnsupportedError`; others push with machine credentials.
   */
  auth?: HostGitAuth | undefined;
};

/**
 * Host-side git operations for the branch-per-step feature: check out a base
 * work branch (later steps), create the step's `scarn/...` work branch, commit
 * the agent's changes excluding Scarn runtime files, and push the branch.
 *
 * Submodule methods mirror the superproject ones but operate with the
 * submodule's own working tree as cwd, against its own `origin`. The push-failure
 * policy (`onPushFailure`) and gitlink handling are decided by the orchestrator,
 * so `pushSubmodule` intentionally lets errors propagate.
 *
 * Split into single-purpose methods mirroring {@link GitCloneService}.
 */
export type GitCommitPushService = {
  checkoutBase(input: CheckoutBaseInput): Promise<void>;
  createBranch(input: CreateBranchInput): Promise<void>;
  commitAll(input: CommitAllInput): Promise<CommitAllResult>;
  push(input: PushInput): Promise<void>;
  submoduleHasChanges(input: SubmoduleHasChangesInput): Promise<boolean>;
  commitInSubmodule(
    input: CommitSubmoduleInput,
  ): Promise<CommitSubmoduleResult>;
  pushSubmodule(input: PushSubmoduleInput): Promise<void>;
};
