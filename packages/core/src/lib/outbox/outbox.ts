import type { Logger } from "@scarn/observability/logging";
import { scheduleBackgroundTask } from "@scarn/core/lib/background-tasks";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import { OutboxDispatcher } from "./dispatch-outbox";
import { DrizzleOutboxRepo } from "./drizzle-outbox-repo";
import { OutboxHandlerRegistry } from "./outbox-handler-registry";
import { currentOutboxKickCollector } from "./outbox-kick-collector";
import type { OutboxRepo } from "./outbox-repo";
import { OutboxWriter } from "./outbox-writer";
import { pruneOutbox, type PruneOutboxResult } from "./prune-outbox";

/**
 * The outbox as `AppContext.outbox` exposes it: the handler registry each
 * context registers its topics on, the repo, `enqueue`, `dispatch`,
 * `kickAfterCommit`, and the daily `prune`.
 *
 * `kickAfterCommit` is called by the code that owns a transaction once it
 * commits: it takes the ids `enqueue` recorded in the current kick
 * collector (bound per request by the API entry points) and dispatches them
 * as a background task, so they go out in about a second instead of on the
 * next sweep. It does nothing outside a collector scope or when nothing was
 * enqueued, and a failed dispatch is logged, never thrown. Correctness never
 * depends on it: the sweep sends whatever a kick misses (decision 11).
 */
export type Outbox = {
  registry: OutboxHandlerRegistry;
  repo: OutboxRepo;
  enqueue: OutboxWriter["enqueue"];
  dispatch: OutboxDispatcher["dispatch"];
  kickAfterCommit(): void;
  /** Deletes finished messages past their retention; see `prune-outbox.ts`. */
  prune(): Promise<PruneOutboxResult>;
};

export const OUTBOX_KICK_BUDGET_MS = 10_000;

export const createOutbox = (options: {
  timeProvider: TimeProvider;
  logger: Logger;
  registry?: OutboxHandlerRegistry | undefined;
  repo?: OutboxRepo | undefined;
}): Outbox => {
  const registry = options.registry ?? new OutboxHandlerRegistry();
  const repo = options.repo ?? new DrizzleOutboxRepo(registry);
  const writer = new OutboxWriter(registry, repo, options.timeProvider);
  const dispatcher = new OutboxDispatcher(
    registry,
    repo,
    options.timeProvider,
    options.logger,
  );
  return {
    registry,
    repo,
    enqueue: (tx, message) => writer.enqueue(tx, message),
    dispatch: (dispatchOptions) => dispatcher.dispatch(dispatchOptions),
    kickAfterCommit: () => {
      const ids = currentOutboxKickCollector()?.take() ?? [];
      if (ids.length === 0) {
        return;
      }
      scheduleBackgroundTask(
        dispatcher.dispatch({
          ids,
          limit: ids.length,
          budgetMs: OUTBOX_KICK_BUDGET_MS,
        }),
        options.logger,
      );
    },
    prune: () =>
      pruneOutbox({
        repo,
        timeProvider: options.timeProvider,
        logger: options.logger,
      }),
  };
};
