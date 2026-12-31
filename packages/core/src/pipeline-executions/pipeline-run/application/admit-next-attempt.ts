import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  CoreValidationError,
  ResourceNotFoundError,
} from "@scarn/core/lib/errors";
import { notSettledError } from "../domain/engine/attempts";
import { isRunFinished } from "../domain/engine/state";
import type { PipelineRunEntity } from "../domain/pipeline-run-entity";
import type { AdvanceError } from "./advance-pipeline-run";
import type { PipelineRunRepo } from "./pipeline-run-repo";
import {
  findFullOwner,
  ownerOf,
  type FullOwner,
  type RunAdmissionDeps,
  type RunOwner,
} from "./run-admission";

export const PIPELINE_RUN_LIMIT_REACHED = "PIPELINE_RUN_LIMIT_REACHED";

/** `decide`'s refusal of an unsettled run, for a check that runs before it. */
export const runNotSettledError = (
  run: PipelineRunEntity,
): CoreValidationError =>
  new CoreValidationError(
    notSettledError(run.toRunInfo()).message,
    "PIPELINE_RUN_NOT_SETTLED",
  );

const limitReachedError = (
  owner: RunOwner,
  { max, heldBy }: FullOwner,
): CoreValidationError => {
  const starter = "scheduleId" in owner ? "schedule" : "event rule";
  const allowed = max === 1 ? "1 run" : `${String(max)} runs`;
  return new CoreValidationError(
    `The ${starter} that started this run allows ${allowed} at a time, and has no free place. Try again when one finishes.`,
    PIPELINE_RUN_LIMIT_REACHED,
    { max, heldBy },
  );
};

/**
 * Whether a settled run may start its next attempt: that opens the run
 * again, so the schedule or event rule that owns it needs a free place. An
 * attempt is never held; a full owner refuses it.
 *
 * Call it before the run or its conversation is locked. A run that ends
 * locks its own row and then its owner, so the owner is locked only for a
 * run read as settled; one read as open is refused here, or it could settle
 * and start an attempt no one counted. Reopening needs the owner's lock, so
 * a run still settled after it is taken stays so for the rest of `tx`.
 */
export const refuseNextAttempt = async (
  run: PipelineRunEntity,
  deps: RunAdmissionDeps & {
    pipelineRunRepo: Pick<PipelineRunRepo, "load">;
  },
  tx: DbExecutor,
): Promise<AdvanceError | null> => {
  const owner = ownerOf(run);
  if (!owner) {
    return null;
  }
  if (!isRunFinished(run.toRunInfo())) {
    return runNotSettledError(run);
  }
  const full = await findFullOwner(owner, deps, tx);
  const current = await deps.pipelineRunRepo.load(run.id, tx);
  if (!current) {
    return new ResourceNotFoundError("Pipeline run", run.id);
  }
  if (!isRunFinished(current.toRunInfo())) {
    return runNotSettledError(current);
  }
  return full ? limitReachedError(owner, full) : null;
};
