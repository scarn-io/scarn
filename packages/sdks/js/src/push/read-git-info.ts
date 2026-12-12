import { execFileSync } from "node:child_process";

/**
 * The git commit and branch a push was made from. The server records them on
 * each version the push creates; either may be missing.
 */
export interface PushGitInfo {
  commit?: string | undefined;
  branch?: string | undefined;
}

const COMMIT = /^[0-9a-f]{7,64}$/i;

const git = (dir: string, args: readonly string[]): string | undefined => {
  try {
    return (
      execFileSync("git", args, {
        cwd: dir,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim() || undefined
    );
  } catch {
    return undefined;
  }
};

/**
 * Reads `dir`'s HEAD commit and branch with the `git` CLI. Outside a repo, or
 * without git installed, both are missing; on a detached HEAD the branch is.
 */
export const readGitInfo = (dir: string): PushGitInfo => {
  const commit = git(dir, ["rev-parse", "HEAD"]);
  if (commit === undefined || !COMMIT.test(commit)) return {};
  const branch = git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  return {
    commit,
    ...(branch !== undefined && branch !== "HEAD" ? { branch } : {}),
  };
};

/** The request body fields for `info`, omitting what's missing. */
export const pushGitBody = (
  info: PushGitInfo | undefined,
): { gitCommit?: string; gitBranch?: string } => ({
  ...(info?.commit !== undefined ? { gitCommit: info.commit } : {}),
  ...(info?.branch !== undefined ? { gitBranch: info.branch } : {}),
});
