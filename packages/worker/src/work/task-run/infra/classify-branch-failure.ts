import {
  GitCommandError,
  isEnvironmentFailure,
  isRepoCorruption,
} from "../../../runtime/runtime-service/infra/git-failure";
import { CommitNotFoundError } from "../application/commit-not-found-error";
import { RepoBranchNotFoundError } from "../application/repo-branch-not-found-error";

/**
 * Whether git ran, reported no network, auth or corruption problem, and
 * printed a line `isAbsence` accepts.
 */
function reportsAbsence(
  // eslint-disable-next-line local/no-unknown-parameter-type -- narrows a caught failure
  error: unknown,
  isAbsence: (line: string) => boolean,
): boolean {
  return (
    error instanceof GitCommandError &&
    error.exitCode !== null &&
    !isEnvironmentFailure(error.stderr) &&
    !isRepoCorruption(error.stderr) &&
    error.stderr.split("\n").some(isAbsence)
  );
}

/** Only Git's explicit missing-remote-ref response establishes branch absence. */
// eslint-disable-next-line local/no-unknown-parameter-type -- narrows a caught failure
export function rethrowBranchFailure(error: unknown, branch: string): never {
  if (
    reportsAbsence(
      error,
      (line) =>
        line === `fatal: couldn't find remote ref ${branch}` ||
        line === `fatal: couldn't find remote ref refs/heads/${branch}`,
    )
  ) {
    throw new RepoBranchNotFoundError(branch);
  }
  throw error;
}

/**
 * Only the remote's refusal of `commit` itself establishes its absence:
 * `not our ref` (protocol v2), or the unadvertised-object refusal older
 * protocols give for a commit they lack or won't serve.
 */
// eslint-disable-next-line local/no-unknown-parameter-type -- narrows a caught failure
export function rethrowCommitFailure(error: unknown, commit: string): never {
  if (
    reportsAbsence(
      error,
      (line) =>
        line.endsWith(`not our ref ${commit}`) ||
        line.endsWith(
          `Server does not allow request for unadvertised object ${commit}`,
        ),
    )
  ) {
    throw new CommitNotFoundError(commit);
  }
  throw error;
}
