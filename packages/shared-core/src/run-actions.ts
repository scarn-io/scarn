import { ActionError, unwrapAction } from "./lib/action-error";
import type {
  AnsweredQuestion,
  RunActionClient,
  SentVisitMessage,
} from "./lib/action-clients";
import type {
  RunVisit,
  RunVisitQuestion,
  RunWithVisits,
} from "./lib/run-api-types";
import {
  resolveStepVisit,
  visitsForNode,
  type ResolvedStepVisit,
} from "./lib/run-visits";

/**
 * The safe actions on a pipeline run: rerun a step visit, message a step,
 * answer a question, and cancel the run. Each is split into a read that finds what the action will
 * touch (so the CLI can confirm it) and the call that does it.
 */

type RunActionOptions = {
  client: RunActionClient;
  runId: string;
};

export async function loadRun(
  options: RunActionOptions,
): Promise<RunWithVisits> {
  const { client, runId } = options;
  const result = await client.pipelineExecutions.getPipelineExecution({
    path: { pipelineExecutionId: runId },
  });
  if (result.error?.status === 404) {
    throw new ActionError("not_found", `Pipeline run ${runId} not found.`);
  }
  return unwrapAction(`load pipeline run ${runId}`, result);
}

/**
 * What a prompt calls the run: its work item's title, or its pipeline's name
 * when it has no work item.
 */
export async function runSubject(
  options: RunActionOptions,
  run: RunWithVisits,
): Promise<string> {
  if (run.workItemTitle !== null) {
    return run.workItemTitle;
  }
  const pipeline = unwrapAction(
    `load pipeline ${run.pipelineDefinitionId}`,
    await options.client.pipelineDefinitions.getPipelineDefinition({
      path: { pipelineDefinitionId: run.pipelineDefinitionId },
    }),
  );
  return pipeline.name;
}

/** One visit an action targets, with its step key and attempt number. */
export type TargetVisit = {
  stepKey: string;
  visit: RunVisit;
  attemptNumber: number;
};

/** {@link resolveStepVisit}, failing with a `not_found` {@link ActionError}. */
export function resolveTarget(
  run: RunWithVisits,
  stepKey: string,
  attempt: number | undefined,
): ResolvedStepVisit {
  try {
    return resolveStepVisit(run, stepKey, attempt);
  } catch (error) {
    throw new ActionError(
      "not_found",
      error instanceof Error ? error.message : String(error),
    );
  }
}

export type RerunSelection =
  | { kind: "step"; stepKey: string; attempt: number | undefined }
  | {
      kind: "failed";
    };

/** The `runs rerun` command for each failed visit, one per line. */
function rerunCommands(run: RunWithVisits, failed: TargetVisit[]): string {
  return failed
    .map(({ stepKey, visit, attemptNumber }) => {
      const command = `  scarn runs rerun ${run.id} --step ${stepKey}`;
      const isOnlyFailure =
        failed.filter((other) => other.stepKey === stepKey).length === 1;
      const isDefault =
        resolveTarget(run, stepKey, undefined).visit.id === visit.id;
      return isOnlyFailure && isDefault
        ? command
        : `${command} --attempt ${String(attemptNumber)}`;
    })
    .join("\n");
}

/**
 * The visit a rerun will restart: the `--step` visit, or the run's one failed
 * step visit. A rerun starts the run's next attempt, which needs a settled
 * run, so `--failed` throws when several steps failed, listing the command
 * for each. It also throws when none did.
 */
export function planRerun(
  run: RunWithVisits,
  selection: RerunSelection,
): TargetVisit {
  if (selection.kind === "step") {
    const { visit, attemptNumber } = resolveTarget(
      run,
      selection.stepKey,
      selection.attempt,
    );
    return { stepKey: selection.stepKey, visit, attemptNumber };
  }
  const failed = run.visits
    .filter((visit) => visit.nodeKind === "step" && visit.status === "failed")
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
    .map((visit) => ({
      stepKey: visit.nodeId,
      visit,
      attemptNumber:
        visitsForNode(run, visit.nodeId).findIndex(
          (candidate) => candidate.id === visit.id,
        ) + 1,
    }));
  const [target] = failed;
  if (target === undefined) {
    throw new ActionError(
      "rejected",
      `Pipeline run ${run.id} has no failed steps to rerun.`,
    );
  }
  if (failed.length > 1) {
    throw new ActionError(
      "rejected",
      `--failed can rerun only one failed step for now, and pipeline run ${run.id} has ${String(failed.length)}. Rerun one of them with --step:\n${rerunCommands(run, failed)}`,
    );
  }
  return target;
}

/** The run after a rerun, in its new attempt, and the visit that replaced the target. */
export type RerunResult = { run: RunWithVisits; newVisitId: string | null };

/** Reruns `target`, which supersedes everything downstream of it. */
export async function rerunVisit(
  options: RunActionOptions & { target: TargetVisit },
): Promise<RerunResult> {
  const { client, runId, target } = options;
  const run = unwrapAction(
    `rerun step "${target.stepKey}" (visit ${target.visit.id})`,
    await client.pipelineExecutions.rerunPipelineExecutionVisit({
      path: { pipelineExecutionId: runId, visitId: target.visit.id },
    }),
  );
  return {
    run,
    newVisitId: visitsForNode(run, target.stepKey).at(-1)?.id ?? null,
  };
}

/** Sends `body` to a step visit; the visit reruns with a new Task carrying it. */
export async function messageStep(
  options: RunActionOptions & {
    stepKey: string;
    attempt: number | undefined;
    body: string;
  },
): Promise<{ target: TargetVisit; sent: SentVisitMessage }> {
  const { client, runId, stepKey } = options;
  const run = await loadRun(options);
  const resolved = resolveTarget(run, stepKey, options.attempt);
  if (resolved.visit.nodeKind !== "step") {
    throw new ActionError(
      "rejected",
      `"${stepKey}" is a ${resolved.visit.nodeKind} node; only steps take messages.`,
    );
  }
  const sent = unwrapAction(
    `message step "${stepKey}"`,
    await client.pipelineExecutions.sendVisitMessage({
      path: { pipelineExecutionId: runId, visitId: resolved.visit.id },
      body: { body: options.body },
    }),
  );
  return {
    target: {
      stepKey,
      visit: resolved.visit,
      attemptNumber: resolved.attemptNumber,
    },
    sent,
  };
}

export async function cancelRun(
  options: RunActionOptions,
): Promise<RunWithVisits> {
  const { client, runId } = options;
  return unwrapAction(
    `cancel pipeline run ${runId}`,
    await client.pipelineExecutions.cancelPipelineExecution({
      path: { pipelineExecutionId: runId },
    }),
  );
}

/**
 * Finds `questionId` among the run's questions and answers it; the wait
 * visit asking it resumes. Works on runs with or without a work item. A
 * question that isn't open is refused before calling.
 */
export async function answerRunQuestion(
  options: RunActionOptions & { questionId: string; body: string },
): Promise<{ question: RunVisitQuestion; answered: AnsweredQuestion }> {
  const { client, runId, questionId } = options;
  const run = await loadRun(options);
  const questions = run.visits.flatMap((visit) => visit.questions);
  const question = questions.find(
    (candidate) => candidate.questionId === questionId,
  );
  if (question === undefined) {
    const open = questions
      .filter((candidate) => candidate.status === "open")
      .map((candidate) => candidate.questionId);
    throw new ActionError(
      "not_found",
      `Pipeline run ${runId} has no question ${questionId}. Open questions: ${open.join(", ") || "(none)"}.`,
    );
  }
  if (question.status !== "open") {
    throw new ActionError(
      "conflict",
      `Question ${questionId} is already ${question.status.replace("_", " ")}.`,
    );
  }
  const answered = unwrapAction(
    `answer question ${questionId}`,
    await client.pipelineExecutions.answerQuestion({
      path: { pipelineExecutionId: runId, questionId },
      body: { body: options.body },
    }),
  );
  return { question, answered };
}
