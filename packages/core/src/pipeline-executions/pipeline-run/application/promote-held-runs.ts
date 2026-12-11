import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { Result } from "@scarn/core/lib/result";
import {
  advancePipelineRun,
  type AdvanceOutcome,
  type AdvancePipelineRunDeps,
} from "./advance-pipeline-run";
import {
  noRunEndedEffects,
  type PipelineRunEndedPort,
} from "./pipeline-run-ended-port";
import { nextToPromote, ownerOf, type RunOwner } from "./run-admission";

/**
 * Starts the owner's oldest held run when it has a free slot (decision 13),
 * in `tx`, where one of its runs just ended; null when nothing started. A
 * promoted run that ends at once promotes the next in turn, through the
 * run-ended port of `deps`.
 */
export const promoteNext = async (
  owner: RunOwner,
  deps: AdvancePipelineRunDeps,
  tx: DbExecutor,
): Promise<AdvanceOutcome | null> => {
  const next = await nextToPromote(owner, deps, tx);
  if (!next) {
    return null;
  }
  await deps.pipelineRunRepo.save(
    next.withStarted(deps.timeProvider.now()),
    tx,
  );
  return Result.unwrap(
    await advancePipelineRun(next.id, { type: "start" }, deps, tx),
  );
};

/**
 * The run-ended port that starts the next held run of the ended run's owner
 * (ADR 0026 run admission). `advanceDeps` is read when a run ends, since the
 * advance deps include this port.
 */
export const promoteHeldRunsPort = (
  advanceDeps: () => AdvancePipelineRunDeps,
): PipelineRunEndedPort => ({
  async ended(run, _completion, tx) {
    const owner = ownerOf(run);
    const promoted = owner ? await promoteNext(owner, advanceDeps(), tx) : null;
    if (!promoted) {
      return noRunEndedEffects();
    }
    return {
      messages: promoted.messages,
      queuedTaskIds: promoted.queuedTaskIds,
      endedSessionObjectKeys: promoted.endedSessionObjectKeys,
      completions: promoted.completions,
    };
  },
});
