"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type {
  NodeVisitContract,
  PipelineExecutionContract,
  PipelineVersionContract,
} from "@scarn/api/frontend-contracts";
import { canRerunVisit } from "./execution-step-action-guards";
import { focusRunPage } from "./page-focus";
import { RerunDialog, type RerunScope, type RunCheck } from "./rerun-dialog";
import type { ExecutionDetailData } from "./use-execution-detail";

export const RUN_CHANGED_REASON =
  "This run has changed since you opened this. Close it to see the latest attempt.";

/** What the dialog was opened on; it keeps showing this if the run changes. */
type OpenedRerun = {
  execution: PipelineExecutionContract;
  version: PipelineVersionContract | null;
  visit: NodeVisitContract;
  scope: RerunScope;
};

const currentVisit = (
  execution: PipelineExecutionContract,
  visitId: string,
): NodeVisitContract | null =>
  execution.visits.find((visit) => visit.id === visitId) ?? null;

/** A settled attempt never changes, so the same one still does what was shown. */
const stillAsShown = (
  opened: OpenedRerun,
  execution: PipelineExecutionContract,
): boolean =>
  execution.attemptNumber === opened.execution.attemptNumber &&
  canRerunVisit(execution, currentVisit(execution, opened.visit.id));

/**
 * The run page's re-run confirmation, open on at most one visit. It closes
 * once the re-run started, keeps a refusal in the dialog, and can't be
 * confirmed after the run moved on from what it shows. A settled run isn't
 * polled, so opening the dialog and a refusal both `reload` it, and it can't
 * be confirmed until that landed. Closed while the re-run is being sent, it
 * is only hidden: opening it again shows that request, and a refusal brings
 * it back.
 */
export function useRerunDialog({
  execution,
  version,
  rerunVisit,
  reload,
  onStarted,
}: {
  /** The run as loaded, not one attempt's view of it. */
  execution: PipelineExecutionContract | null;
  version: PipelineVersionContract | null;
  rerunVisit: ExecutionDetailData["rerunVisit"];
  reload: ExecutionDetailData["reload"];
  /** The next attempt started from `visit`, which it supersedes. */
  onStarted?: (visit: NodeVisitContract) => void;
}): {
  /** Does nothing for a visit that can't be re-run. */
  openRerun: (visit: NodeVisitContract, scope: RerunScope) => void;
  dialog: ReactNode;
} {
  const [opened, setOpened] = useState<OpenedRerun | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [hidden, setHidden] = useState(false);
  const [check, setCheck] = useState<RunCheck>({ state: "checking" });
  const [startedCount, setStartedCount] = useState(0);
  const requestRef = useRef<symbol | null>(null);
  const checkRef = useRef<symbol | null>(null);
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const executionId = execution?.id ?? null;

  useEffect(
    () => () => {
      requestRef.current = null;
      checkRef.current = null;
      setOpened(null);
      setHidden(false);
      setPending(false);
      setError("");
    },
    [executionId],
  );

  useEffect(() => {
    if (startedCount > 0) focusRunPage();
  }, [startedCount]);

  const checkRun = async () => {
    const current = Symbol("check");
    checkRef.current = current;
    setCheck({ state: "checking" });
    const outcome = await reload();
    if (checkRef.current !== current) return;
    setCheck(
      outcome.ok
        ? { state: "current" }
        : { state: "failed", error: outcome.error },
    );
  };

  const openRerun = (visit: NodeVisitContract, scope: RerunScope) => {
    if (requestRef.current) setHidden(false);
    if (!execution || requestRef.current) return;
    const target = currentVisit(execution, visit.id);
    if (!canRerunVisit(execution, target)) return;
    setError("");
    setOpened({ execution, version, visit: target, scope });
    void checkRun();
  };

  if (!execution || opened?.execution.id !== execution.id || hidden) {
    return { openRerun, dialog: null };
  }

  const changed = !pending && !stillAsShown(opened, execution);

  const confirm = async () => {
    if (requestRef.current || changed || check.state !== "current") return;
    const request = Symbol("rerun");
    requestRef.current = request;
    setPending(true);
    setError("");
    const outcome = await rerunVisit(opened.visit.id);
    if (requestRef.current !== request) return;
    requestRef.current = null;
    setPending(false);
    setHidden(false);
    if (outcome.ok) {
      setOpened(null);
      if (!hiddenRef.current) setStartedCount((count) => count + 1);
      onStarted?.(opened.visit);
    } else {
      setError(outcome.error);
      void checkRun();
    }
  };

  return {
    openRerun,
    dialog: (
      <RerunDialog
        execution={opened.execution}
        version={version ?? opened.version}
        visit={opened.visit}
        scope={opened.scope}
        pending={pending}
        error={error}
        check={check}
        blockedReason={changed ? RUN_CHANGED_REASON : ""}
        onRetryCheck={() => {
          void checkRun();
        }}
        onConfirm={() => {
          void confirm();
        }}
        onClose={() => {
          if (pending) setHidden(true);
          else setOpened(null);
        }}
      />
    ),
  };
}
