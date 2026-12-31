"use client";

/**
 * A step's page body as one chat (`buildStepTimeline`): for each run, a
 * divider, its steering, its work, its conversation messages and its
 * findings. The latest run's work shows in full and follows the scroll while
 * live; earlier runs' work folds to a line that reads its logs only once
 * opened. A step that handed over to a person ends with the conversation's
 * unsent messages, status line and waiting actions.
 */

import { Alert, Box, Stack } from "@mui/material";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { NodeVisitContract } from "@scarn/api/frontend-contracts";
import {
  ConversationActions,
  ConversationStatusLine,
  DEFAULT_AGENT_NAME,
} from "@/components/conversations/conversation-panel";
import {
  ConversationMessage,
  LocalMessage,
} from "@/components/conversations/conversation-messages";
import { grantRequestCardContext } from "@/components/conversations/grant-request-api";
import type {
  ConversationActionOutcome,
  ConversationData,
} from "@/components/conversations/use-conversation";
import { FindingsCard } from "./findings-card";
import { QuoteButton } from "./quote-button";
import { NO_FOLLOW, RunBody, useNowMs } from "./run-body";
import {
  buildStepTimeline,
  type StepTimelineItem,
  type TimelineAgentMessages,
} from "./step-timeline";
import { FoldedWork, RunDivider, SteerMessage } from "./step-timeline-parts";
import { isRunLive, type StepThreadRun } from "./step-thread-model";

export function StepTimeline({
  runs,
  visits,
  conversation,
  agentName = DEFAULT_AGENT_NAME,
  scrollRef,
  onQuote,
  onOpenOutput,
  onOpenLogs,
  onOpenDetails,
  agentMessages = "all",
  focusRunNumber = null,
  readOnly = false,
}: {
  runs: StepThreadRun[];
  /** The visits whose results may belong to these runs. */
  visits: readonly NodeVisitContract[];
  /** The step's conversation; `null` when it never handed over. */
  conversation: ConversationData | null;
  agentName?: string;
  /** The page's scroll container; the latest live run follows it. */
  scrollRef: RefObject<HTMLElement | null>;
  /** Absent when there's no message box to quote into. */
  onQuote?: (text: string) => void;
  onOpenOutput: (run: StepThreadRun) => void;
  onOpenLogs: (run: StepThreadRun) => void;
  /** Opens the Details drawer on a visit. */
  onOpenDetails: (visitId: string) => void;
  /**
   * `"unworked"` leaves out an agent message its run's shown work already
   * ends with (`buildStepTimeline`).
   */
  agentMessages?: TimelineAgentMessages;
  /** Scrolls to this run's divider (the status line's run picker, `?run=`). */
  focusRunNumber?: number | null;
  /** An earlier attempt: no following, live status, unsent messages or actions. */
  readOnly?: boolean;
}) {
  const messages = conversation?.conversation?.messages;
  const [openWork, setOpenWork] = useState<Record<string, boolean>>({});
  const [finalTexts, setFinalTexts] = useState<Record<string, string | null>>(
    {},
  );
  const reportFinalText = useCallback(
    (taskRunId: string, finalText: string | null) => {
      setFinalTexts((current) =>
        current[taskRunId] === finalText
          ? current
          : { ...current, [taskRunId]: finalText },
      );
    },
    [],
  );
  const latestTaskRunId = runs.at(-1)?.taskRunId;
  const workFinalText = useMemo(
    () =>
      new Map(
        Object.entries(finalTexts).filter(
          ([taskRunId]) =>
            taskRunId === latestTaskRunId || openWork[taskRunId] === true,
        ),
      ),
    [finalTexts, openWork, latestTaskRunId],
  );
  const items = useMemo(
    () =>
      buildStepTimeline({
        runs,
        messages: messages ?? [],
        visits,
        agentMessages,
        workFinalText,
      }),
    [runs, messages, visits, agentMessages, workFinalText],
  );
  const nowMs = useNowMs(runs.some((run) => isRunLive(run.status)));
  const [shownTaskId, setShownTaskId] = useState<string | null>(null);

  const showWork = (taskId: string) => {
    setOpenWork((current) => ({ ...current, [taskId]: true }));
    setShownTaskId(taskId);
  };
  useEffect(() => {
    if (shownTaskId === null) return;
    const divider = scrollRef.current?.querySelector<HTMLElement>(
      `[data-run-start][data-task-id="${shownTaskId}"]`,
    );
    if (divider && typeof divider.scrollIntoView === "function") {
      divider.scrollIntoView({ block: "start", behavior: "smooth" });
    }
    setShownTaskId(null);
  }, [shownTaskId, scrollRef]);
  const focusTaskId =
    focusRunNumber === null
      ? null
      : (runs.find((run) => run.runNumber === focusRunNumber)?.taskRunId ??
        null);
  const focusedTaskId = useRef<string | null>(null);
  useEffect(() => {
    if (focusTaskId === focusedTaskId.current) return;
    focusedTaskId.current = focusTaskId;
    if (focusTaskId !== null) setShownTaskId(focusTaskId);
  }, [focusTaskId]);

  const renderItem = (item: StepTimelineItem) => {
    switch (item.type) {
      case "runStart":
        return (
          <RunDivider
            run={item.run}
            cause={item.cause}
            onOpenOutput={() => {
              onOpenOutput(item.run);
            }}
            onOpenLogs={() => {
              onOpenLogs(item.run);
            }}
          />
        );
      case "steer":
        return <SteerMessage message={item.message} />;
      case "work":
        if (item.folded) {
          return (
            <FoldedWork
              run={item.run}
              nowMs={nowMs}
              open={openWork[item.run.taskRunId] ?? false}
              onToggle={(open) => {
                setOpenWork((current) => ({
                  ...current,
                  [item.run.taskRunId]: open,
                }));
              }}
              onOpenLogs={() => {
                onOpenLogs(item.run);
              }}
              onFinalText={reportFinalText}
            />
          );
        }
        return (
          <RunBody
            run={item.run}
            live={isRunLive(item.run.status)}
            nowMs={nowMs}
            followRef={readOnly ? NO_FOLLOW : scrollRef}
            onOpenOutput={() => {
              onOpenOutput(item.run);
            }}
            onOpenLogs={() => {
              onOpenLogs(item.run);
            }}
            chrome="timeline"
            onFinalText={reportFinalText}
          />
        );
      case "message":
        return (
          <ConversationMessage
            message={item.message}
            agentName={agentName}
            onShowWork={showWork}
            grantRequest={
              conversation?.conversation
                ? grantRequestCardContext(
                    conversation.conversation,
                    item.message.grantRequestId,
                    conversation.refetch,
                    readOnly,
                  )
                : null
            }
          />
        );
      case "findings":
        return (
          <FindingsCard
            result={item.result}
            defaultOpen={item.latest}
            onOpenDetails={() => {
              onOpenDetails(item.visitId);
            }}
          />
        );
    }
  };

  return (
    <Box sx={{ position: "relative" }} data-testid="step-timeline">
      <Stack spacing={3}>
        {items.map((item) => (
          <Box key={item.key} data-timeline-item={item.type}>
            {renderItem(item)}
          </Box>
        ))}
        {conversation && !readOnly ? (
          <ConversationTail data={conversation} agentName={agentName} />
        ) : null}
        {readOnly && conversation?.error ? (
          <Alert severity="error">{conversation.error}</Alert>
        ) : null}
      </Stack>
      {onQuote ? <QuoteButton onQuote={onQuote} /> : null}
    </Box>
  );
}

/** What follows the timeline on a handed-over step, as `ConversationPanel` ends. */
function ConversationTail({
  data,
  agentName,
}: {
  data: ConversationData;
  agentName: string;
}) {
  const [actionError, setActionError] = useState("");
  const report = (outcome: ConversationActionOutcome) => {
    setActionError(outcome.ok ? "" : outcome.error);
  };
  return (
    <>
      {data.localMessages.map((message) => (
        <LocalMessage
          key={message.localId}
          message={message}
          onRetry={() => {
            void data.retry(message.localId);
          }}
        />
      ))}
      {data.conversation ? (
        <ConversationStatusLine
          conversation={data.conversation}
          agentName={agentName}
        />
      ) : null}
      {data.error ? <Alert severity="error">{data.error}</Alert> : null}
      <ConversationActions data={data} onOutcome={report} />
      {actionError ? <Alert severity="error">{actionError}</Alert> : null}
    </>
  );
}
