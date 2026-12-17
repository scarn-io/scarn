/**
 * Why a queued Task is still waiting, derived at read time (ADR 0031,
 * decision 9): only a worker whose owner has `code:write` can claim a run
 * whose Task holds the repo grant, so such a run may wait longer than usual.
 */
import { Alert } from "@mui/material";
import { holdsRepoWrite } from "@scarn/core/tasks/task/domain/grants";
import type { TaskRunSummaryContract } from "@scarn/api/frontend-contracts";
import type { TaskDetail } from "./task-api";

/** How long a run may sit queued before the page explains the wait. */
export const REPO_WRITE_WAIT_THRESHOLD_MS = 2 * 60 * 1000;

export const REPO_WRITE_WAITING_TEXT =
  "Waiting for a worker whose owner can write code";

export function taskWaitingReason(
  task: Pick<TaskDetail, "grants">,
  runs: readonly Pick<TaskRunSummaryContract, "status" | "createdAt">[],
  now: number,
): string | null {
  const latestRun = runs.at(-1);
  if (latestRun?.status !== "queued") return null;
  if (!holdsRepoWrite(task.grants)) return null;
  const queuedFor = now - Date.parse(latestRun.createdAt);
  return queuedFor >= REPO_WRITE_WAIT_THRESHOLD_MS
    ? REPO_WRITE_WAITING_TEXT
    : null;
}

export function TaskWaitingReason({
  task,
  runs,
}: {
  task: Pick<TaskDetail, "grants">;
  runs: readonly Pick<TaskRunSummaryContract, "status" | "createdAt">[];
}) {
  const reason = taskWaitingReason(task, runs, Date.now());
  if (reason === null) return null;
  return (
    <Alert severity="info" data-testid="task-waiting-reason">
      {reason}
    </Alert>
  );
}
