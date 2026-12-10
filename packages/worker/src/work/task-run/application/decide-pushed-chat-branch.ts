/** The branch a chat run pushed, as reported on completion or yield. */
export type PushedChatBranch = { workBranch: string; headCommit: string };

/**
 * Decision 6's end-of-run rule for a chat run: report the branch HEAD is on
 * only when HEAD is on a named branch other than the checked-out base, and
 * that branch is on the remote at HEAD's commit. Inputs are raw git outputs:
 * `headRef` from `git rev-parse --abbrev-ref HEAD` (`HEAD` when detached),
 * `headCommit` from `git rev-parse HEAD`, and `remoteCommit` the sha
 * `git ls-remote origin refs/heads/<branch>` printed (null when none).
 */
export function decidePushedChatBranch(input: {
  headRef: string;
  headCommit: string;
  baseBranch: string;
  remoteCommit: string | null;
}): PushedChatBranch | null {
  const branch = input.headRef.trim();
  const headCommit = input.headCommit.trim();
  if (branch === "" || branch === "HEAD") return null;
  if (branch === input.baseBranch.trim()) return null;
  if (headCommit === "" || input.remoteCommit?.trim() !== headCommit) {
    return null;
  }
  return { workBranch: branch, headCommit };
}

/** The sha `git ls-remote <remote> refs/heads/<branch>` printed for `branch`. */
export function parseLsRemoteCommit(
  output: string,
  branch: string,
): string | null {
  const ref = `refs/heads/${branch}`;
  for (const line of output.split("\n")) {
    const [sha, name] = line.trim().split(/\s+/u);
    if (sha && name === ref) return sha;
  }
  return null;
}

/**
 * The branch fields a completion or yield sends. A chat run (the launch can
 * read its pushed branch) reports what {@link decidePushedChatBranch} found,
 * with its commit (nothing when reading it fails: the run's work is done);
 * other runs report their work branch unless its push failed.
 */
export async function endOfRunBranchFields(
  environment: {
    workBranch: string | null;
    createdFromBranch: string | null;
    readPushedChatBranch?: (() => Promise<PushedChatBranch | null>) | undefined;
  },
  pushFailed: boolean,
): Promise<{
  workBranch: string | null;
  createdFromBranch: string | null;
  headCommit?: string;
}> {
  if (environment.readPushedChatBranch) {
    const pushed = await environment.readPushedChatBranch().catch(() => null);
    return pushed
      ? {
          workBranch: pushed.workBranch,
          createdFromBranch: null,
          headCommit: pushed.headCommit,
        }
      : { workBranch: null, createdFromBranch: null };
  }
  return {
    workBranch: pushFailed ? null : environment.workBranch,
    createdFromBranch: environment.createdFromBranch,
  };
}
