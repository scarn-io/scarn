/**
 * Adapts a Task's runs to the run view's `StepThreadRun` shape so the Task
 * view can reuse the step page's transcript and logs panels, and joins the
 * runs of every Task in a conversation into one thread.
 */
import type {
  ConversationTaskContract,
  TaskRunSummaryContract,
} from "@scarn/api/frontend-contracts";
import type { StepThreadRun } from "@/components/executions/step-thread-model";

/** `runs` oldest first, as `GET /api/tasks/:taskId/runs` returns them. */
export function taskThreadRuns(
  runs: readonly TaskRunSummaryContract[],
): StepThreadRun[] {
  return runs.map((run, index) => ({
    taskRunId: run.id,
    previousTaskRunId: run.previousTaskRunId,
    status: run.status,
    createdAt: run.createdAt,
    messages: [],
    sessionRestored: run.sessionRestored,
    runNumber: index + 1,
    visitId: null,
    attemptNumber: run.attempt,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    workBranch: run.workBranch,
  }));
}

/**
 * What a later Task's divider says: "Follow-up · Task 2" or "Steered ·
 * Task 3". Tasks have no number of their own, so N is the Task's place in
 * its conversation, counting from 1.
 */
export function conversationTaskCause(
  task: Pick<ConversationTaskContract, "origin">,
  ordinal: number,
): string | null {
  switch (task.origin) {
    case "initial":
      return null;
    case "follow_up":
      return `Follow-up · Task ${String(ordinal)}`;
    case "steer":
      return `Steered · Task ${String(ordinal)}`;
  }
}

/**
 * The whole conversation's runs, oldest Task first, numbered as one thread.
 * The first run of every later Task carries its `taskCause`. A Task whose
 * runs haven't loaded is left out; `runsByTask` maps a Task id to its runs.
 * When the page's Task isn't among `tasks` (no conversation, or not read
 * yet) it's the page's runs alone.
 */
export function conversationThreadRuns({
  tasks,
  pageTaskId,
  pageRuns,
  runsByTask,
}: {
  tasks: readonly ConversationTaskContract[];
  pageTaskId: string;
  pageRuns: readonly TaskRunSummaryContract[];
  runsByTask: ReadonlyMap<string, readonly TaskRunSummaryContract[]>;
}): StepThreadRun[] {
  if (!tasks.some((task) => task.id === pageTaskId)) {
    return taskThreadRuns(pageRuns);
  }
  const threadRuns: StepThreadRun[] = [];
  tasks.forEach((task, index) => {
    const runs = task.id === pageTaskId ? pageRuns : runsByTask.get(task.id);
    if (!runs) return;
    const taskCause = conversationTaskCause(task, index + 1);
    taskThreadRuns(runs).forEach((run, runIndex) => {
      threadRuns.push({
        ...run,
        runNumber: threadRuns.length + 1,
        ...(runIndex === 0 && taskCause !== null ? { taskCause } : {}),
      });
    });
  });
  return threadRuns;
}
