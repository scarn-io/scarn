import type { TaskRunEntity } from "@scarn/core/tasks/task-run/domain/task-run-entity";
import { isLaterRun } from "./task-run-place";

type PinnedRun = Pick<TaskRunEntity, "turn" | "attempt" | "baseCommit">;

/**
 * The commit a new run of a Task pins to: the `baseCommit` of the latest of
 * `runs` that has one, so a run that failed before pinning doesn't unpin the
 * Task. Null when none has.
 */
export const latestBaseCommit = (runs: readonly PinnedRun[]): string | null =>
  runs
    .filter((run) => run.baseCommit !== null)
    .reduce<PinnedRun | null>(
      (latest, run) =>
        latest === null || isLaterRun(run, latest) ? run : latest,
      null,
    )?.baseCommit ?? null;

type ReportingRun = Pick<TaskRunEntity, "workBranch" | "headCommit">;

/**
 * Where the turn after `run` starts when `run` is a chat run that reported
 * the branch it pushed (decision 6 of `docs/plans/explicit-chats.md`): that
 * branch at the reported commit. Null when it reported none.
 */
export const reportedHead = (
  run: ReportingRun | undefined,
): { baseBranch: string; baseCommit: string } | null =>
  run?.workBranch && run.headCommit
    ? { baseBranch: run.workBranch, baseCommit: run.headCommit }
    : null;

type TurnRun = Pick<
  TaskRunEntity,
  "turn" | "attempt" | "baseBranch" | "baseCommit"
>;

/**
 * Where a retry of `failed` starts: the base branch of its turn's first
 * attempt (where the turn before left the work), and that turn's pinned
 * commit (the latest of its attempts that has one, so an attempt that
 * failed before pinning doesn't unpin it). `runs` may hold any of the Task's
 * runs; only `failed`'s turn is read.
 */
export const retryBase = (
  runs: readonly TurnRun[],
  failed: TurnRun,
): { baseBranch: string | null; baseCommit: string | null } => {
  const turn = [...runs, failed].filter((run) => run.turn === failed.turn);
  const first = turn.reduce((earliest, run) =>
    run.attempt < earliest.attempt ? run : earliest,
  );
  return { baseBranch: first.baseBranch, baseCommit: latestBaseCommit(turn) };
};
