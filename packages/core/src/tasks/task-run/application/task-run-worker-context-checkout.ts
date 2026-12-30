import type { RepoConfig } from "@scarn/shared-core/steps";
import { chatCheckoutBranch } from "./task-run-worker-context-repo-ask";
import type { StepSteering } from "./task-run-worker-context-steering";

/**
 * What a run checks out. A step on an exact commit has no base branch of its
 * own and ignores the upstream and continued work branches.
 */
export const resolveRunCheckout = (
  run: { baseBranch: string | null },
  repo: RepoConfig,
  {
    isChat,
    steering,
  }: { isChat: boolean; steering: Pick<StepSteering, "continuedBranch"> },
): {
  checksOutCommit: boolean;
  stepBaseBranch: string | null;
  baseWorkBranch: string | null;
} => {
  const checksOutCommit = repo.mode === "commit";
  const stepBaseBranch = repo.mode === "commit" ? null : repo.baseBranch;
  if (isChat) {
    return {
      checksOutCommit,
      stepBaseBranch,
      baseWorkBranch: chatCheckoutBranch(run.baseBranch, stepBaseBranch),
    };
  }
  if (checksOutCommit) {
    return { checksOutCommit, stepBaseBranch, baseWorkBranch: null };
  }
  return {
    checksOutCommit,
    stepBaseBranch,
    baseWorkBranch:
      steering.continuedBranch?.workBranch ??
      (stepBaseBranch === null ? run.baseBranch : null),
  };
};
