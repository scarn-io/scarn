import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbTransaction } from "@scarn/core/lib/db/db-executor";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { InboundEventAdapter } from "./inbound-event-adapter";
import type {
  InboundEventCompletion,
  InboundEventRepo,
} from "./inbound-event-repo";

export type ProcessInboundEventDeps<Event> = {
  inboundEventRepo: InboundEventRepo;
  adapter: InboundEventAdapter<Event>;
  /** Opens a fresh root transaction, never a savepoint in the caller's transaction. */
  transaction: <T>(run: (tx: DbTransaction) => Promise<T>) => Promise<T>;
  timeProvider: TimeProvider;
};

/**
 * Owns the delivery lock and durable completion. Adapter exceptions propagate
 * after rolling back event completion, leaving its previous sweepable state.
 * Dispatch effects commit independently and survive adapter exceptions. Opted-in
 * dispatch errors roll back before a classified failure is committed separately;
 * replay preserves all decisions except the adapter's explicit retry reason.
 * Notification errors after completion never retry committed work.
 */
export const processInboundEvent = async <Event>(
  id: UuidV7,
  deps: ProcessInboundEventDeps<Event>,
): Promise<"processed" | "failed" | "skipped"> => {
  const finished = await deps.transaction(async (tx) => {
    const row = await deps.inboundEventRepo.claimReceived(
      id,
      tx,
      deps.adapter.source,
    );
    if (!row) return null;
    const read = deps.adapter.read(row);
    let completion: InboundEventCompletion;
    if (!read.success) {
      completion = { status: "failed", reason: "unreadable" };
    } else {
      const dispatches = await deps.inboundEventRepo.listDispatches(id, tx);
      completion = await deps.adapter.process(read.value, {
        tx,
        dispatch: async (key, decide) => {
          const existing = dispatches.find(
            (dispatch) =>
              dispatch.projectId === key.projectId &&
              dispatch.automationId === key.automationId &&
              dispatch.ruleKey === key.ruleKey,
          );
          if (
            existing &&
            !(
              deps.adapter.retryDispatch &&
              existing.outcome === "failed" &&
              existing.reason === deps.adapter.retryDispatch.reason
            )
          )
            return existing;
          const store = async (
            value: Awaited<ReturnType<typeof decide>>,
            projectTx: DbTransaction,
          ) => {
            const dispatch = { ...value, ...key };
            if (existing) {
              if (!deps.inboundEventRepo.replaceFailedDispatch) {
                throw new Error("Retryable dispatch storage is not supported");
              }
              await deps.inboundEventRepo.replaceFailedDispatch(
                id,
                dispatch,
                projectTx,
              );
            } else {
              await deps.inboundEventRepo.appendDispatch(
                id,
                dispatch,
                deps.timeProvider.now(),
                projectTx,
              );
            }
            return dispatch;
          };
          let dispatch;
          try {
            dispatch = await deps.transaction(async (projectTx) =>
              store(await decide(projectTx), projectTx),
            );
          } catch (error) {
            const reason = deps.adapter.retryDispatch?.classify(error);
            if (!reason) throw error;
            const committed = (
              await deps.inboundEventRepo.listDispatches(id, tx)
            ).find(
              (value) =>
                value.projectId === key.projectId &&
                value.automationId === key.automationId &&
                value.ruleKey === key.ruleKey,
            );
            if (
              committed &&
              !(
                committed.outcome === "failed" &&
                committed.reason === deps.adapter.retryDispatch?.reason
              )
            ) {
              dispatch = committed;
            } else {
              dispatch = await deps.transaction((projectTx) =>
                store(
                  {
                    outcome: "failed",
                    reason,
                    taskId: null,
                    pipelineRunId: null,
                  },
                  projectTx,
                ),
              );
            }
          }
          if (existing) dispatches.splice(dispatches.indexOf(existing), 1);
          dispatches.push(dispatch);
          return dispatch;
        },
      });
    }
    await deps.inboundEventRepo.finish(
      id,
      completion,
      deps.timeProvider.now(),
      tx,
    );
    return { read, completion };
  });
  if (!finished) return "skipped";
  if (finished.read.success) {
    await deps.adapter.afterCommit?.(finished.read.value, finished.completion);
  }
  return finished.completion.status;
};
