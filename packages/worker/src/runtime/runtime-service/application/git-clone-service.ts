import type { GitCacheLogger } from "./git-mirror-cache";
import type { HostGitAuth } from "./host-git-auth";

export type CloneRepositoryInput = {
  gitUrl: string;
  workspacePath: string;
  /** Read credentials for the clone; machine credentials when omitted. */
  auth?: HostGitAuth | undefined;
  /** Receives the git mirror cache's visible log lines, when provided. */
  logger?: GitCacheLogger | undefined;
};

export type CloneRepositoryResult = {
  resolvedBranch: string;
};

export type GitCloneService = {
  cloneRepository(input: CloneRepositoryInput): Promise<CloneRepositoryResult>;
};
