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
import type { EventRuleAdmissionOwner } from "../infra/event-rule-admission-queries";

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
 * Schedules promote synchronously (ADR 0026). Event rules, Slack mentions
 * included, enqueue a durable wakeup instead, so the scheduler acquires their owner
 * mutex before any conversation/group locks. Deps are deferred to avoid a
 * cycle through the run-ended port.
 */
export const promoteHeldRunsPort = (
  advanceDeps: () => AdvancePipelineRunDeps,
  eventOwnerWakeup?: (
    owner: EventRuleAdmissionOwner,
    tx: DbExecutor,
  ) => Promise<void>,
): PipelineRunEndedPort => ({
  async ended(run, _completion, tx) {
    const owner = ownerOf(run);
    if (owner && "eventRuleId" in owner && eventOwnerWakeup) {
      await eventOwnerWakeup(
        {
          projectId: run.projectId,
          eventRuleId: owner.eventRuleId,
          scope: owner.scope,
        },
        tx,
      );
      return noRunEndedEffects();
    }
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
