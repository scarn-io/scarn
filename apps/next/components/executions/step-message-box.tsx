"use client";

import { useEffect, useMemo } from "react";
import type {
  NodeVisitContract,
  PipelineExecutionContract,
  PipelineVersionContract,
  TaskRunContract,
} from "@scarn/api/frontend-contracts";
import { useHasProjectPermission } from "@/components/project-route-context";
import { buildSelectionHref } from "./execution-detail-params";
import type { AskAboutTaskContext } from "./ask-about-task-message";
import {
  canAskAboutVisit,
  canRerunVisit,
  resolveStepMessageGate,
  unsettledRunReason,
} from "./execution-step-action-guards";
import type { ExecutionStepItem } from "./execution-step-items";
import {
  describeStep,
  rerunPreview,
  type RerunPreviewStep,
} from "./rerun-preview";
import { ReplacedDrafts } from "./replaced-drafts";
import { StepAskComposer } from "./step-ask-composer";
import { useStepDraft } from "./step-drafts";
import { StepEndPills } from "./step-end-pills";
import { StepMessageComposer } from "./step-message-composer";
import type { SendStepMessageOutcome } from "./use-execution-detail";
import { latestVisitTask } from "./visit-status";

/**
 * The end of a settled step's chat: the "Retry with steering" pill, which
 * opens `StepMessageComposer` in place, and "Ask a question about this",
 * which opens `StepAskComposer` (a new Chat about the visit's latest Task).
 * Retry follows the rerun gate; Ask shows on any settled step for a member
 * with `executions:write` (`canAskAboutVisit`), once the latest Task loaded.
 * Resolves the gate from the viewer's permission and the selected visit, names the steps a
 * send re-runs (it supersedes what a re-run from the visit does, so
 * `rerunPreview` tells). A disabled gate shows the composer with its reason,
 * except that a run which hasn't settled only disables the Retry pill, unless
 * a message is being written. Replies to a waiting agent go through the
 * conversation's reply box, not here. What is written, its quote (set by the
 * timeline's Quote button, which opens the composer), which composer is open
 * and how its send is going are the visit's drafts (`step-drafts`), cleared by
 * Cancel or once a send succeeds. While no composer is open, text left on a
 * visit a new attempt replaced is offered above (`ReplacedDrafts`).
 */
export function StepMessageBox({
  execution,
  version,
  step,
  stepItems,
  visit,
  selectedTask,
  isMutating,
  pathname,
  searchParams,
  sendVisitMessage,
}: {
  execution: PipelineExecutionContract;
  /** The run's pipeline version; without it, a merge is assumed to re-run. */
  version: PipelineVersionContract | null;
  step: ExecutionStepItem;
  /** Every node of the run, for the titles in the re-run consequence line. */
  stepItems: readonly ExecutionStepItem[];
  visit: NodeVisitContract | null;
  selectedTask: TaskRunContract | null;
  isMutating: boolean;
  pathname: string;
  searchParams: URLSearchParams;
  sendVisitMessage: (
    visitId: string,
    body: string,
    quoteText?: string,
  ) => Promise<SendStepMessageOutcome>;
}) {
  const canWriteExecutions = useHasProjectPermission("executions:write");
  const steer = useStepDraft("steer", visit?.id ?? null);
  const ask = useStepDraft("ask", visit?.id ?? null);
  const { open: composing, quote, sending } = steer.draft;
  const { focused: steerFocused } = steer;
  const { focused: askFocused } = ask;
  useEffect(() => {
    if (steer.draft.focus) steerFocused();
    if (ask.draft.focus) askFocused();
  }, [steer.draft.focus, steerFocused, ask.draft.focus, askFocused]);
  const { rerunSteps, asksAgain } = useMemo(() => {
    const describe = (entry: RerunPreviewStep) =>
      describeStep({
        ...entry,
        title:
          stepItems.find((item) => item.nodeId === entry.nodeId)?.title ??
          entry.title,
      });
    const preview = visit ? rerunPreview(execution, version, visit) : null;
    return {
      rerunSteps: preview?.runsAgain.map(describe) ?? [],
      asksAgain: preview?.asksAgain.map(describe) ?? [],
    };
  }, [execution, version, visit, stepItems]);

  const latestTask = visit ? latestVisitTask(visit) : null;
  const latestTaskId = latestTask?.taskId;
  const latestTaskRun =
    latestTaskId !== undefined && selectedTask?.id === latestTaskId
      ? selectedTask
      : null;
  const askContext: AskAboutTaskContext | null =
    latestTaskRun && canAskAboutVisit(canWriteExecutions, visit)
      ? {
          taskId: latestTaskRun.taskId,
          stepName: step.title,
          workBranch:
            latestTaskRun.workBranch ?? latestTask?.workBranch ?? null,
        }
      : null;
  const openAsk = askContext ? ask.open : undefined;
  const rerunGate = resolveStepMessageGate({
    canWriteExecutions,
    execution,
    visit,
    nodeKind: step.kind,
    taskKind: latestTaskRun?.kind ?? null,
    currentVisitHref: buildSelectionHref(pathname, searchParams, {
      kind: "step",
      nodeId: step.nodeId,
      visitId: null,
    }),
    isMutating: isMutating && !sending,
  });
  const handleSend = async (body: string, quoteText: string | null) =>
    visit !== null &&
    (await steer.send(() =>
      sendVisitMessage(visit.id, body, quoteText ?? undefined),
    ));

  if (ask.draft.open && askContext && !quote) {
    return (
      <StepAskComposer
        context={askContext}
        onCancel={ask.clear}
        autoFocus={ask.draft.focus}
        draft={ask}
      />
    );
  }
  const replacedDrafts =
    composing || quote ? null : (
      <ReplacedDrafts
        run={execution}
        nodeId={step.nodeId}
        visit={visit}
        canContinue={[
          ...(rerunGate.kind === "ready" ? (["steer"] as const) : []),
          ...(askContext ? (["ask"] as const) : []),
        ]}
      />
    );
  if (rerunGate.kind === "hidden") {
    return (
      <>
        {replacedDrafts}
        <StepEndPills onAsk={openAsk} />
      </>
    );
  }
  const waitsForRun =
    rerunGate.kind === "disabled" &&
    unsettledRunReason(execution, (run) => canRerunVisit(run, visit)) !== null;
  if (waitsForRun && !composing && !quote) {
    return (
      <>
        {replacedDrafts}
        <StepEndPills retryBlockedReason={rerunGate.reason} onAsk={openAsk} />
      </>
    );
  }
  if (rerunGate.kind === "ready" && !composing && !quote) {
    return (
      <>
        {replacedDrafts}
        <StepEndPills onRetry={steer.open} onAsk={openAsk} />
      </>
    );
  }

  return (
    <>
      {replacedDrafts}
      <StepMessageComposer
        gate={rerunGate}
        rerunSteps={rerunSteps}
        asksAgain={asksAgain}
        quote={quote}
        onClearQuote={steer.clearQuote}
        pending={sending}
        error={steer.draft.error}
        onSend={handleSend}
        onCancel={
          rerunGate.kind === "ready" || waitsForRun ? steer.clear : undefined
        }
        autoFocus={steer.draft.focus}
        draft={[steer.draft.body, steer.setBody]}
      />
    </>
  );
}
