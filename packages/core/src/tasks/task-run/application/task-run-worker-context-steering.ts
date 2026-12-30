import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { TaskRunWorkerContextContract } from "../contracts/task-run-contracts";
import type { TaskRunEntity } from "../domain/task-run-entity";
import type { TaskRunHistoryEntry } from "./task-run-history-reader";
import type { LoadRunArtifacts } from "./task-run-worker-context-run-artifacts";

export const PREVIOUS_RUN_TRANSCRIPT_RELATIVE_PATH =
  ".scarn/previous-run/transcript.txt";
export const PREVIOUS_RUN_FINDINGS_RELATIVE_PATH =
  ".scarn/previous-run/findings.json";

export type ContinuedBranch = {
  from: "previous_run" | "earlier_run";
  workBranch: string;
};

/**
 * What a Task's previous-run chain contributes to its worker context: for a
 * steer Task's turn 1 or a run past turn 1, the previous run and the branch
 * to continue from: a yielded previous run's work branch, else the nearest
 * succeeded run's. For a run past turn 1, the
 * previous run is the turn before's last attempt, whichever attempt of its
 * own turn the run is (decision 7). `currentTurnRunIds` are the run's turn's
 * attempts, oldest first, the run itself last.
 */
export type StepSteering = {
  previousRun: TaskRunWorkerContextContract["previousRun"];
  continuedBranch: ContinuedBranch | null;
  currentTurnRunIds: UuidV7[];
};

const CONTINUABLE_STATUSES = new Set(["succeeded", "yielded"]);

const findContinuedBranch = async (
  earlierRuns: TaskRunHistoryEntry[],
  loadRunArtifacts: LoadRunArtifacts,
): Promise<ContinuedBranch | null> => {
  const previous = earlierRuns.at(-1);
  if (previous?.status === "yielded") {
    const workBranch = (await loadRunArtifacts(previous.taskRunId))?.workBranch;
    if (workBranch) {
      return { from: "previous_run", workBranch };
    }
  }
  const nearestSucceeded = earlierRuns
    .filter((run) => run.status === "succeeded")
    .at(-1);
  if (!nearestSucceeded) {
    return null;
  }
  const workBranch = (await loadRunArtifacts(nearestSucceeded.taskRunId))
    ?.workBranch;
  if (!workBranch) {
    return null;
  }
  return {
    from: nearestSucceeded === previous ? "previous_run" : "earlier_run",
    workBranch,
  };
};

/**
 * For a run past turn 1 or a steer Task's turn 1, the previous run it carries
 * on from. Any other turn-1 attempt (a retry of it, or a rerun without a
 * message) starts fresh, and so does a later turn whose turn before didn't
 * end succeeded or yielded. The steering messages themselves are in the
 * Task's conversation.
 */
export const loadStepSteering = async ({
  history,
  run,
  steered = false,
  loadRunArtifacts,
}: {
  history: TaskRunHistoryEntry[];
  run: Pick<TaskRunEntity, "turn" | "attempt">;
  /**
   * Turn 1 of a steer Task, whose message is in its conversation: it
   * carries on from the previous run.
   */
  steered?: boolean | undefined;
  loadRunArtifacts: LoadRunArtifacts;
}): Promise<StepSteering> => {
  const continuesPrevious = steered && run.turn === 1;
  const turnStart = Math.max(0, history.length - run.attempt);
  const currentTurnRunIds = history
    .slice(turnStart)
    .map((entry) => entry.taskRunId);
  const earlierRuns = continuesPrevious
    ? history.slice(0, -1)
    : history.slice(0, turnStart);
  const previous = earlierRuns.at(-1);
  if (
    !previous ||
    (!continuesPrevious &&
      (run.turn === 1 || !CONTINUABLE_STATUSES.has(previous.status)))
  ) {
    return {
      previousRun: null,
      continuedBranch: null,
      currentTurnRunIds,
    };
  }

  const [previousTask, continuedBranch] = await Promise.all([
    loadRunArtifacts(previous.taskRunId),
    findContinuedBranch(earlierRuns, loadRunArtifacts),
  ]);
  return {
    previousRun: {
      taskRunId: previous.taskRunId,
      status: previous.status,
      transcriptRelativePath: PREVIOUS_RUN_TRANSCRIPT_RELATIVE_PATH,
      findingsRelativePath: PREVIOUS_RUN_FINDINGS_RELATIVE_PATH,
      findingsJson: previousTask?.resultJson ?? null,
    },
    continuedBranch,
    currentTurnRunIds,
  };
};

const buildBranchLine = (
  continuedBranch: ContinuedBranch | null,
  baseWorkBranch: string | null,
  stepBaseBranch: string | null,
  checksOutCommit: boolean,
): string => {
  if (checksOutCommit) {
    return "The repository is checked out at the exact commit this step names, detached, with no work branch.";
  }
  if (continuedBranch?.from === "previous_run") {
    return `Your work branch starts from that run's branch, ${continuedBranch.workBranch}.`;
  }
  if (continuedBranch?.from === "earlier_run") {
    return `Your work branch starts from ${continuedBranch.workBranch}, the branch of the last run of this step that succeeded.`;
  }
  if (stepBaseBranch !== null) {
    return "No earlier run of this step left a work branch to build on, so your work branch starts from the step's base branch.";
  }
  return baseWorkBranch
    ? `No earlier run of this step left a work branch to build on, so your work branch starts from the upstream branch, ${baseWorkBranch}.`
    : "No earlier run of this step left a work branch to build on, so your work branch starts from the repository's base branch.";
};

/**
 * The previous-run block added after the step instructions, ending with a
 * blank line; empty when the run doesn't carry on from a previous run.
 */
export const buildSteeringPromptLines = ({
  steering,
  baseWorkBranch,
  stepBaseBranch,
  checksOutCommit,
}: {
  steering: StepSteering;
  baseWorkBranch: string | null;
  /** The step's `baseBranch` template; set, it beats the upstream branch. */
  stepBaseBranch: string | null;
  /** The step's repo mode is `commit`: it has no work branch. */
  checksOutCommit: boolean;
}): string[] => {
  if (!steering.previousRun) {
    return [];
  }
  return [
    `This run continues the previous run of this step (status: ${steering.previousRun.status}).`,
    steering.previousRun.status === "yielded"
      ? "It handed the conversation to a person, so it has no findings."
      : `Its findings: ${PREVIOUS_RUN_FINDINGS_RELATIVE_PATH}`,
    `Its full transcript: ${PREVIOUS_RUN_TRANSCRIPT_RELATIVE_PATH}. Its final message is at the end. If the file is missing, the transcript was unavailable.`,
    "Search it for what you need; don't read it whole.",
    buildBranchLine(
      steering.continuedBranch,
      baseWorkBranch,
      stepBaseBranch,
      checksOutCommit,
    ),
    "Start your final message with one line saying what changed since the previous run.",
    "",
  ];
};
