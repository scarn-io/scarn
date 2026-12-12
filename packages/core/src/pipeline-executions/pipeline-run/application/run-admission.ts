/**
 * Run admission (ADR 0026, decision 13): an owner that starts runs (a
 * schedule, event rule or Slack thread) limits its whole runs with
 * `max` open and `waiting` held. A held run is `active` with `startedAt`
 * null and no visits; the engine hasn't entered its start node.
 *
 * Schedules and Slack threads lock their owner row before counting. Event
 * rules use the canonical event-group advisory mutex and count standalone
 * Tasks and keyed reservations as well as whole runs.
 *
 * A Slack thread owns the runs its mentions start (decisions 11 and 19 of
 * `docs/plans/slack-mention-pipelines.md`), with the constant
 * `SLACK_THREAD_RUN_LIMIT`.
 */
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { PipelineRunEntity } from "../domain/pipeline-run-entity";
import type { PipelineRunRepo } from "./pipeline-run-repo";
import {
  findEventRuleAdmissionOwner,
  lockEventRuleAdmission,
  readEventRuleAdmissionLimit,
  readEventRuleOccupancy,
} from "../infra/event-rule-admission-queries";

export type RunOwner =
  { scheduleId: UuidV7 } | { eventRuleId: UuidV7 } | { slackThreadId: UuidV7 };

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
    | "lockEventRuleOwner"
    | "listOpenByEventRuleId"
    | "lockSlackThreadOwner"
    | "listOpenBySlackThreadId"
  >;
};

/** Locks the owner's admission mutex for `tx`; its current limit, or null when gone. */
const lockOwner = async (
  owner: RunOwner,
  deps: RunAdmissionDeps,
  tx: DbExecutor,
): Promise<RunLimit | null> => {
  if ("scheduleId" in owner) {
    return deps.pipelineRunRepo.lockScheduleOwner(owner.scheduleId, tx);
  }
  if ("eventRuleId" in owner) {
    const eventOwner = await findEventRuleAdmissionOwner(owner.eventRuleId, tx);
    if (!eventOwner) return null;
    await lockEventRuleAdmission(eventOwner, tx);
    return readEventRuleAdmissionLimit(eventOwner, tx);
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
      : "eventRuleId" in owner
        ? await deps.pipelineRunRepo.listOpenByEventRuleId(
            owner.eventRuleId,
            tx,
          )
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
 * mutex for the rest of `tx`.
 */
export const admit = async (
  owner: RunOwner,
  limit: RunLimit,
  deps: RunAdmissionDeps,
  tx: DbExecutor,
): Promise<Admission> => {
  const currentLimit = (await lockOwner(owner, deps, tx)) ?? limit;
  const { runs, started, held } = await openRunsOf(owner, deps, tx);
  const eventOwner =
    "eventRuleId" in owner
      ? await findEventRuleAdmissionOwner(owner.eventRuleId, tx)
      : null;
  const occupancy = eventOwner
    ? await readEventRuleOccupancy(eventOwner, tx)
    : { holding: started.length, waiting: held.length };
  if (occupancy.holding < currentLimit.max) {
    return { decision: "start" };
  }
  if (occupancy.waiting < currentLimit.waiting) {
    return { decision: "hold" };
  }
  return { decision: "skip", heldBy: runs.map((run) => run.id) };
};

/**
 * The owner's oldest held run, when fewer than its `max` runs are started;
 * null otherwise. Locks the owner mutex for the rest of `tx`. Event owners
 * call this from their fresh scheduler transaction, never a foreign release.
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
  const eventOwner =
    "eventRuleId" in owner
      ? await findEventRuleAdmissionOwner(owner.eventRuleId, tx)
      : null;
  const holding = eventOwner
    ? (await readEventRuleOccupancy(eventOwner, tx)).holding
    : started.length;
  const next = held[0];
  return next && holding < limit.max ? next : null;
};

/** The owner of a run that admission limits; null for any other run. */
export const ownerOf = (run: PipelineRunEntity): RunOwner | null => {
  if (run.startedByScheduleId) {
    return { scheduleId: run.startedByScheduleId };
  }
  if (run.startedByEventRuleId) {
    return { eventRuleId: run.startedByEventRuleId };
  }
  if (run.startedBySlackThreadId) {
    return { slackThreadId: run.startedBySlackThreadId };
  }
  return null;
};
