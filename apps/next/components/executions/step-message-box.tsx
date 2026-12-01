"use client";

import { useMemo, useState } from "react";
import type {
  NodeVisitContract,
  PipelineExecutionContract,
  TaskRunContract,
} from "@scarn/api/frontend-contracts";
import { useHasProjectPermission } from "@/components/project-route-context";
import { buildSelectionHref } from "./execution-detail-params";
import type { AskAboutTaskContext } from "./ask-about-task-message";
import {
  canAskAboutVisit,
  resolveStepMessageGate,
} from "./execution-step-action-guards";
import type { ExecutionStepItem } from "./execution-step-items";
import { StepAskComposer } from "./step-ask-composer";
import { StepEndPills } from "./step-end-pills";
import { StepMessageComposer } from "./step-message-composer";
import type { SendStepMessageOutcome } from "./use-execution-detail";
import { latestVisitTask } from "./visit-status";

/**
 * The display names of the steps a message to `step` re-runs: the step
 * itself, then every step after it in position order.
 */
export function rerunStepNames(
  step: ExecutionStepItem,
  stepItems: readonly ExecutionStepItem[],
): string[] {
  const after = stepItems
    .filter((item) => item.position > step.position && item.kind === "step")
    .sort((left, right) => left.position - right.position);
  return [step, ...after].map((item) => item.title);
}

/**
 * The end of a settled step's chat: the "Retry with steering" pill, which
 * opens `StepMessageComposer` in place, and "Ask a question about this",
 * which opens `StepAskComposer` (a new Chat about the visit's latest Task).
 * Retry follows the rerun gate; Ask shows on any settled step for a member
 * with `executions:write` (`canAskAboutVisit`), once the latest Task loaded.
 * Resolves the gate from the viewer's permission, the selected visit and how the step ends, names the steps a
 * send re-runs, and owns the in-flight and error state of a send. A disabled
 * gate shows the composer with its reason. Replies to a waiting agent go
 * through the conversation's reply box, not here. The quote is owned by the
 * page (the timeline's Quote button sets it), opens the composer, and is
 * cleared once a send succeeds.
 */
export function StepMessageBox({
  execution,
  step,
  stepItems,
  visit,
  selectedTask,
  isMutating,
  pathname,
  searchParams,
  quote,
  onClearQuote,
  endsWith,
  sendVisitMessage,
}: {
  execution: PipelineExecutionContract;
  step: ExecutionStepItem;
  /** Every node of the run, for the re-run consequence line. */
  stepItems: readonly ExecutionStepItem[];
  visit: NodeVisitContract | null;
  selectedTask: TaskRunContract | null;
  isMutating: boolean;
  pathname: string;
  searchParams: URLSearchParams;
  quote: string | null;
  onClearQuote: () => void;
  /** How the step ends, from its conversation; `null` while unknown. */
  endsWith: "findings" | "conversation" | null;
  sendVisitMessage: (
    visitId: string,
    body: string,
    quoteText?: string,
  ) => Promise<SendStepMessageOutcome>;
}) {
  const canWriteExecutions = useHasProjectPermission("executions:write");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [composing, setComposing] = useState(false);
  const [asking, setAsking] = useState(false);
  const rerunSteps = useMemo(
    () => rerunStepNames(step, stepItems),
    [step, stepItems],
  );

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
  const openAsk = askContext
    ? () => {
        setAsking(true);
      }
    : undefined;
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
    endsWith,
  });
  const handleSend = async (body: string, quoteText: string | null) => {
    if (!visit) return false;
    setSending(true);
    setError("");
    const outcome = await sendVisitMessage(
      visit.id,
      body,
      quoteText ?? undefined,
    );
    setSending(false);
    if (outcome.ok) {
      onClearQuote();
      setComposing(false);
    } else setError(outcome.error);
    return outcome.ok;
  };

  if (asking && askContext && !quote) {
    return (
      <StepAskComposer
        context={askContext}
        onCancel={() => {
          setAsking(false);
        }}
      />
    );
  }
  if (rerunGate.kind === "hidden") return <StepEndPills onAsk={openAsk} />;
  if (rerunGate.kind === "ready" && !composing && !quote) {
    return (
      <StepEndPills
        onRetry={() => {
          setComposing(true);
        }}
        onAsk={openAsk}
      />
    );
  }

  return (
    <StepMessageComposer
      gate={rerunGate}
      rerunSteps={rerunSteps}
      quote={quote}
      onClearQuote={onClearQuote}
      pending={sending}
      error={error}
      onSend={handleSend}
      onCancel={
        rerunGate.kind === "ready"
          ? () => {
              setComposing(false);
              setError("");
              onClearQuote();
            }
          : undefined
      }
      autoFocus={composing}
    />
  );
}
