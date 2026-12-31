import type { Result } from "@scarn/core/lib/result";
import {
  rerunVisitInputSchema,
  type PipelineExecutionContract,
  type RerunVisitInput,
} from "../contracts/pipeline-run-contracts";
import type { AdvanceError } from "./advance-pipeline-run";
import {
  commandPipelineRun,
  fixedEvent,
  type PipelineRunCommandDeps,
} from "./command-pipeline-run";

/**
 * Reruns a settled run from a visit, as its next attempt: supersedes the
 * visit and every visit after it and creates a fresh visit for the node.
 * Other lanes are carried forward as they ended. Refused while the schedule or
 * event rule that owns the run has no free place.
 */
export const rerunVisit = async (
  input: RerunVisitInput,
  deps: PipelineRunCommandDeps,
): Promise<Result<PipelineExecutionContract, AdvanceError>> => {
  const parsed = rerunVisitInputSchema.parse(input);
  const outcome = await commandPipelineRun(
    parsed.pipelineExecutionId,
    {
      startsAttempt: true,
      event: fixedEvent({
        type: "rerun_from",
        visitId: parsed.visitId,
        userId: deps.userAuthz.actorId,
      }),
    },
    deps,
  );
  return outcome.ok
    ? { ok: true, value: outcome.value.pipelineExecution }
    : outcome;
};
