/**
 * Run admission (ADR 0026, decision 13): an owner that starts runs (a
 * schedule or a Slack thread; webhook rules later) limits its whole runs with
 * `max` open and `waiting` held. A held run is `active` with `startedAt`
 * null and no visits; the engine hasn't entered its start node.
 *
 * `admit` and `promoteNext` lock the owner row before counting, so two
 * ticks, or a tick and a promotion, never both start a run past `max`.
 *
 * A Slack thread owns the runs its mentions start (decisions 11 and 19 of
 * `docs/plans/slack-mention-pipelines.md`), with the constant
 * `SLACK_THREAD_RUN_LIMIT`.
 */
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { PipelineRunEntity } from "../domain/pipeline-run-entity";
import type { PipelineRunRepo } from "./pipeline-run-repo";

export type RunOwner = { scheduleId: UuidV7 } | { slackThreadId: UuidV7 };

export type RunLimit = { max: number; waiting: number };

/** One open run per Slack thread; up to 10 more mentions wait their turn. */
export const SLACK_THREAD_RUN_LIMIT: RunLimit = { max: 1, waiting: 10 };

export type Admission =
  | { decision: "start" }
  | { decision: "hold" }
  /** `heldBy`: the owner's open runs, oldest first. */
  | { decision: "skip"; heldBy: UuidV7[] };

export type RunAdmissionDeps = {
  pipelineRunRepo: Pick<
    PipelineRunRepo,
    | "lockScheduleOwner"
    | "listOpenByScheduleId"
    | "lockSlackThreadOwner"
    | "listOpenBySlackThreadId"
  >;
};

/** Locks the owner row for the rest of `tx`; its limit, or null when gone. */
const lockOwner = async (
  owner: RunOwner,
  deps: RunAdmissionDeps,
  tx: DbExecutor,
): Promise<RunLimit | null> => {
  if ("scheduleId" in owner) {
    return deps.pipelineRunRepo.lockScheduleOwner(owner.scheduleId, tx);
  }
  const found = await deps.pipelineRunRepo.lockSlackThreadOwner(
    owner.slackThreadId,
    tx,
  );
  return found ? SLACK_THREAD_RUN_LIMIT : null;
};

const openRunsOf = async (
  owner: RunOwner,
  deps: RunAdmissionDeps,
  tx: DbExecutor,
) => {
  const runs =
    "scheduleId" in owner
      ? await deps.pipelineRunRepo.listOpenByScheduleId(owner.scheduleId, tx)
      : await deps.pipelineRunRepo.listOpenBySlackThreadId(
          owner.slackThreadId,
          tx,
        );
  return {
    runs,
    started: runs.filter((run) => !run.isHeld),
    held: runs.filter((run) => run.isHeld),
  };
};

/**
 * Whether the owner's next run starts now (fewer than `max` started), is
 * created held (fewer than `waiting` held) or is skipped. Locks the owner
 * row for the rest of `tx`.
 */
export const admit = async (
  owner: RunOwner,
  limit: RunLimit,
  deps: RunAdmissionDeps,
  tx: DbExecutor,
): Promise<Admission> => {
  await lockOwner(owner, deps, tx);
  const { runs, started, held } = await openRunsOf(owner, deps, tx);
  if (started.length < limit.max) {
    return { decision: "start" };
  }
  if (held.length < limit.waiting) {
    return { decision: "hold" };
  }
  return { decision: "skip", heldBy: runs.map((run) => run.id) };
};

/**
 * The owner's oldest held run, when fewer than its `max` runs are started;
 * null otherwise. Locks the owner row for the rest of `tx`. The caller (the
 * transaction where one of the owner's runs ended) starts it.
 */
export const nextToPromote = async (
  owner: RunOwner,
  deps: RunAdmissionDeps,
  tx: DbExecutor,
): Promise<PipelineRunEntity | null> => {
  const limit = await lockOwner(owner, deps, tx);
  if (!limit) {
    return null;
  }
  const { started, held } = await openRunsOf(owner, deps, tx);
  const next = held[0];
  return next && started.length < limit.max ? next : null;
};

/** The owner of a run that admission limits; null for any other run. */
export const ownerOf = (run: PipelineRunEntity): RunOwner | null => {
  if (run.startedByScheduleId) {
    return { scheduleId: run.startedByScheduleId };
  }
  if (run.startedBySlackThreadId) {
    return { slackThreadId: run.startedBySlackThreadId };
  }
  return null;
};
