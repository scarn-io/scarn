/**
 * Run admission (ADR 0026, decision 13): an owner that starts runs (a
 * schedule or event rule) limits its whole runs with `max` open and
 * `waiting` held. A held run is `active` with `startedAt` null and no
 * visits; the engine hasn't entered its start node.
 *
 * Schedules lock their owner row before counting. Event rules use the
 * canonical event-group advisory mutex and count standalone Tasks and keyed
 * reservations as well as whole runs, each only within one admission scope
 * (the rule's resolved `concurrency.key`, or `''`).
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

/** An event rule's owner is one admission scope of the rule (`''` without `concurrency.key`). */
export type RunOwner =
  { scheduleId: UuidV7 } | { eventRuleId: UuidV7; scope: string };

export type RunLimit = { max: number; waiting: number };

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
  const eventOwner = await findEventRuleAdmissionOwner(
    owner.eventRuleId,
    owner.scope,
    tx,
  );
  if (!eventOwner) return null;
  await lockEventRuleAdmission(eventOwner, tx);
  return readEventRuleAdmissionLimit(eventOwner, tx);
};

const openRunsOf = async (
  owner: RunOwner,
  deps: RunAdmissionDeps,
  tx: DbExecutor,
) => {
  const runs =
    "scheduleId" in owner
      ? await deps.pipelineRunRepo.listOpenByScheduleId(owner.scheduleId, tx)
      : await deps.pipelineRunRepo.listOpenByEventRuleId(
          owner.eventRuleId,
          owner.scope,
          tx,
        );
  return {
    runs,
    started: runs.filter((run) => !run.isHeld),
    held: runs.filter((run) => run.isHeld),
  };
};

/** How many places the owner's work holds, and how much of it waits. */
const occupancyOf = async (
  owner: RunOwner,
  open: Awaited<ReturnType<typeof openRunsOf>>,
  tx: DbExecutor,
): Promise<{ holding: number; waiting: number }> => {
  const eventOwner =
    "eventRuleId" in owner
      ? await findEventRuleAdmissionOwner(owner.eventRuleId, owner.scope, tx)
      : null;
  return eventOwner
    ? await readEventRuleOccupancy(eventOwner, tx)
    : { holding: open.started.length, waiting: open.held.length };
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
  const open = await openRunsOf(owner, deps, tx);
  const occupancy = await occupancyOf(owner, open, tx);
  if (occupancy.holding < currentLimit.max) {
    return { decision: "start" };
  }
  if (occupancy.waiting < currentLimit.waiting) {
    return { decision: "hold" };
  }
  return { decision: "skip", heldBy: open.runs.map((run) => run.id) };
};

/**
 * The owner's oldest held run (for an event rule, in the same scope), when fewer than its `max` runs are started;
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
  const open = await openRunsOf(owner, deps, tx);
  const { holding } = await occupancyOf(owner, open, tx);
  const next = open.held[0];
  return next && holding < limit.max ? next : null;
};

/** An owner with no free place: its `max`, and its started runs, oldest first. */
export type FullOwner = { max: number; heldBy: UuidV7[] };

/**
 * The owner's limit when it has no place for another started run; null when
 * it has one, or is gone. Locks the owner mutex for the rest of `tx`.
 */
export const findFullOwner = async (
  owner: RunOwner,
  deps: RunAdmissionDeps,
  tx: DbExecutor,
): Promise<FullOwner | null> => {
  const limit = await lockOwner(owner, deps, tx);
  if (!limit) {
    return null;
  }
  const open = await openRunsOf(owner, deps, tx);
  const { holding } = await occupancyOf(owner, open, tx);
  return holding < limit.max
    ? null
    : { max: limit.max, heldBy: open.started.map((run) => run.id) };
};

/** The owner of a run that admission limits; null for any other run. */
export const ownerOf = (run: PipelineRunEntity): RunOwner | null => {
  if (run.startedByScheduleId) {
    return { scheduleId: run.startedByScheduleId };
  }
  if (run.startedByEventRuleId) {
    return {
      eventRuleId: run.startedByEventRuleId,
      scope: run.admissionScope,
    };
  }
  return null;
};
