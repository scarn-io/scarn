/** A chat run's repo access and commit pin, as the launch sees it. */
export type RepoContextLaunchInput = {
  /**
   * The chat's Task holds the repo grant: its container may push to the
   * project's repo. Without it the `pushInsteadOf` guardrail stays.
   */
  write: boolean;
  /** The pinned commit; null until a run pins it. */
  baseCommit: string | null;
  /**
   * Reports a freshly resolved commit (and the branch it came from) and
   * returns the stored commit, which the run must use.
   */
  pinBaseCommit(input: {
    baseCommit: string;
    baseBranch: string;
  }): Promise<string>;
};

/**
 * Whether the run's container may push: only a chat whose Task holds the repo
 * grant. A step never pushes from its container; the worker pushes for it.
 */
export function containerMayPush(
  repoContext: RepoContextLaunchInput | undefined,
): boolean {
  return repoContext?.write === true;
}
