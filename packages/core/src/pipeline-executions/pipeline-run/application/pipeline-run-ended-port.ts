import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { ConversationMessageEntity } from "@scarn/core/conversations/conversation/domain/conversation-message-entity";
import type { PipelineRunEntity } from "../domain/pipeline-run-entity";
import type { RunCompletion } from "../domain/run-completion";

/**
 * What a run-ended handler did in the transaction that the advance must pass
 * on to its caller: messages and Tasks it queued (starting another run), the
 * agent sessions to delete after commit, and the runs it ended in turn.
 */
export type RunEndedEffects = {
  messages: ConversationMessageEntity[];
  queuedTaskIds: UuidV7[];
  endedSessionObjectKeys: string[];
  completions: RunCompletion[];
};

/**
 * Told when a run moves to `succeeded`, `failed` or `cancelled` (decision 13
 * of `docs/plans/slack-mention-pipelines.md`), inside the transaction that
 * moved it, once per completion. `run` is the run as that advance left it.
 * Promoting held runs and replying to a run's Slack thread hang off it.
 */
export type PipelineRunEndedPort = {
  ended(
    run: PipelineRunEntity,
    completion: RunCompletion,
    tx: DbExecutor,
  ): Promise<RunEndedEffects>;
};

export const noRunEndedEffects = (): RunEndedEffects => ({
  messages: [],
  queuedTaskIds: [],
  endedSessionObjectKeys: [],
  completions: [],
});

export const noopPipelineRunEndedPort: PipelineRunEndedPort = {
  ended: () => Promise.resolve(noRunEndedEffects()),
};

/** Tells each port in order, in the same transaction, and merges their effects. */
export const composeRunEndedPorts = (
  ...ports: PipelineRunEndedPort[]
): PipelineRunEndedPort => ({
  async ended(run, completion, tx) {
    const merged = noRunEndedEffects();
    for (const port of ports) {
      const effects = await port.ended(run, completion, tx);
      merged.messages.push(...effects.messages);
      merged.queuedTaskIds.push(...effects.queuedTaskIds);
      merged.endedSessionObjectKeys.push(...effects.endedSessionObjectKeys);
      merged.completions.push(...effects.completions);
    }
    return merged;
  },
});
