"use client";

/**
 * The selected node's page, flowing in the run page's one scroller
 * (`scrollRef`) under the run header: the step's status line
 * (`StepStatusLine`: status, duration, "run 2 of 3" and the run picker for
 * `?run=`), the sticky URL tab bar (`?view=`, {@link StepPageTabs}):
 * Conversation | Logs | Input & output | Artifacts (N), then the tab's body.
 * Once the status line has scrolled under the tab bar (an
 * `IntersectionObserver`), the tab bar names the step and its lane. For a
 * step node Conversation is the selected visit's chat (`StepTimeline`: every
 * run's work, messages and findings in one timeline) and Logs is
 * `StepLogsView` for one run (`?run=`). Changing tab or run scrolls back to
 * the top, except Conversation and a live Logs view, which start at the
 * bottom; on Conversation `?run=` scrolls to that run's divider. Wait nodes show their decision or the
 * questions they wait on, and end nodes their outcome, in place of the
 * conversation. A run's Output and a findings card open Input & output on
 * their visit; a run's Logs link switches to Logs on that run. Under the
 * chat, sticking to the scroller's bottom: the reply box while the agent
 * waits on a person, else the message box slot (the settled step's end
 * pills).
 * Selecting agent text quotes it into the message box; the page is keyed by
 * visit, so a quote never outlives its visit.
 */

import { Alert, Box, CircularProgress, Stack, Typography } from "@mui/material";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import type {
  NodeVisitContract,
  PipelineExecutionContract,
} from "@scarn/api/frontend-contracts";
import {
  ConversationMessageBox,
  acceptsReplies,
} from "@/components/conversations/conversation-panel";
import { ConversationScroller } from "@/components/conversations/conversation-scroller";
import { useConversation } from "@/components/conversations/use-conversation";
import { useHasProjectPermission } from "@/components/project-route-context";
import type { StepPagePatch, StepView } from "./execution-detail-params";
import type { ExecutionHeaderStep } from "./execution-header-step";
import type { ExecutionStepItem } from "./execution-step-items";
import type { LogStreamFilter } from "./log-viewer";
import { retriesWithSteering } from "./execution-step-action-guards";
import { downloadRunLogs } from "./log-download";
import type { StepMenuAction } from "./step-actions-menu";
import { StepArtifactsTab, visitArtifactTaskId } from "./step-artifacts-tab";
import { StepIoTab } from "./step-io-tab";
import { StepLogsView, selectLogsRun } from "./step-logs-view";
import {
  STEP_TABS_BAR_HEIGHT,
  StepPageTabs,
  activeStepPageTab,
  stepPageTabs,
  stepTabPanelProps,
} from "./step-page-tabs";
import { StepStatusLine } from "./step-status-line";
import { StepTimeline } from "./step-timeline-view";
import {
  buildThreadRuns,
  isRunLive,
  visitThreadRuns,
  type StepThreadRun,
} from "./step-thread-model";
import type { StepThreadData } from "./use-step-thread";
import { useTaskRunArtifacts } from "./use-task-run-artifacts";
import { useTaskRunLogsSnapshot } from "./use-task-run-logs";
import { latestVisitTask } from "./visit-status";
import { EndNodePanel } from "./visit-node-panels";
import type { WaitControls } from "./use-wait-controls";
import { WaitVisitPanel } from "./wait-visit-panel";

/** The quote attached to the message box, and how to drop it. */
export type MessageBoxQuote = {
  quote: string | null;
  onClearQuote: () => void;
};

/** The thread column's max width. */
const THREAD_COLUMN_WIDTH = 760;

export function StepPage({
  execution,
  step,
  visit,
  thread,
  banner,
  renderMessageBox,
  view,
  logFilter,
  logsRunNumber,
  onNavigate,
  scrollRef,
  statusStep,
  renderStepMenu,
  waitControls,
  onConversationChanged,
}: {
  execution: PipelineExecutionContract;
  step: ExecutionStepItem;
  /** The selected visit of the node; `null` when it hasn't been visited. */
  visit: NodeVisitContract | null;
  thread: StepThreadData;
  /** Shown above the body (the mobile steps panel and page alerts). */
  banner?: ReactNode;
  /** `null` when the node takes no messages (wait/succeed/fail). */
  renderMessageBox: ((quote: MessageBoxQuote) => ReactNode) | null;
  view: StepView;
  /** The Logs view's stream filter (`?filter=`). */
  logFilter: LogStreamFilter;
  /** The run the page shows (`?run=`); `null` is the latest. */
  logsRunNumber: number | null;
  /** Writes the step page's URL params. */
  onNavigate: (patch: StepPagePatch) => void;
  /** The run page's one scroller, which this page flows in. */
  scrollRef: RefObject<HTMLDivElement | null>;
  /** The step as the status line and the sticky tab bar name it. */
  statusStep: ExecutionHeaderStep;
  /**
   * The step's `⋯` menu, at the end of the status line, given the actions
   * this page adds ("Download logs" for the shown run).
   */
  renderStepMenu: (pageActions: readonly StepMenuAction[]) => ReactNode;
  /** What a wait node's pane can do. */
  waitControls: WaitControls;
  /** Runs after a conversation action, so the run catches up with it. */
  onConversationChanged?: () => void;
}) {
  const statusLineRef = useRef<HTMLDivElement>(null);
  const statusLineGone = useScrolledAway(statusLineRef, scrollRef);
  const [quote, setQuote] = useState<string | null>(null);
  const canWriteExecutions = useHasProjectPermission("executions:write");
  const canCreateComments = useHasProjectPermission("comments:write");
  const conversationId =
    visit?.nodeKind === "step" ? visit.conversationId : null;
  const conversation = useConversation(conversationId, {
    refreshKey: conversationRefreshKey(visit),
    onChanged: onConversationChanged,
    taskId: visit ? (latestVisitTask(visit)?.taskId ?? null) : null,
  });
  const replying =
    conversationId !== null &&
    canCreateComments &&
    acceptsReplies(conversation.conversation);
  const canQuote =
    renderMessageBox !== null &&
    canWriteExecutions &&
    !replying &&
    visit !== null &&
    retriesWithSteering(visit);
  const tabs = stepPageTabs(visit);
  const activeTab = activeStepPageTab(tabs, view);
  const artifactTaskId = visit ? visitArtifactTaskId(visit) : null;
  const artifacts = useTaskRunArtifacts(artifactTaskId);
  const loadArtifacts = artifacts.load;
  useEffect(() => {
    if (artifactTaskId !== null) loadArtifacts();
  }, [artifactTaskId, loadArtifacts]);

  const runs = useMemo((): StepThreadRun[] => {
    if (!visit) return [];
    if (thread.thread && thread.thread.runs.length > 0) {
      return buildThreadRuns(thread.thread.runs, execution.visits);
    }
    if (thread.loading) return [];
    return visitThreadRuns(visit);
  }, [visit, thread, execution.visits]);
  const shownRun = selectLogsRun(runs, logsRunNumber);
  const startsAtBottom =
    activeTab === "conversation"
      ? visit?.nodeKind === "step"
      : activeTab === "logs" && shownRun !== null && isRunLive(shownRun.status);
  const startsAtBottomRef = useRef(startsAtBottom);
  startsAtBottomRef.current = startsAtBottom;
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    element.scrollTop = startsAtBottomRef.current ? element.scrollHeight : 0;
  }, [scrollRef, activeTab, logsRunNumber]);

  const readLoadedLogs = useTaskRunLogsSnapshot();
  const pageMenuActions: StepMenuAction[] = shownRun
    ? [
        {
          key: "download-logs",
          label: "Download logs",
          onSelect: () => {
            const loaded = readLoadedLogs(shownRun.taskRunId);
            if (!loaded) {
              onNavigate({ view: "logs" });
              return;
            }
            downloadRunLogs({
              stepName: step.title,
              runNumber: shownRun.runNumber,
              lines: loaded.lines,
              complete: loaded.complete,
            });
          },
        },
      ]
    : [];

  const openVisitIo = (visitId: string) => {
    onNavigate(
      visitId === visit?.id
        ? { view: "io" }
        : { view: "io", visit: visitId, run: null },
    );
  };
  const openLogs = (runNumber: number | null) => {
    onNavigate({ view: "logs", run: runNumber });
  };
  const openVisitDetails = () => {
    if (visit) openVisitIo(visit.id);
  };

  const body = (() => {
    if (!visit) {
      return (
        <Typography variant="body2" color="text.secondary">
          The run hasn&apos;t reached this node.
        </Typography>
      );
    }
    if (visit.nodeKind === "wait") {
      return (
        <WaitVisitPanel
          visit={visit}
          workItemId={execution.workItemId}
          controls={waitControls}
          onOpenDetails={openVisitDetails}
        />
      );
    }
    if (visit.nodeKind === "succeed" || visit.nodeKind === "fail") {
      return <EndNodePanel visit={visit} onOpenDetails={openVisitDetails} />;
    }
    if (runs.length > 0 || conversationId !== null) {
      return (
        <StepTimeline
          runs={runs}
          visits={step.visits}
          conversation={conversationId !== null ? conversation : null}
          agentName={step.title}
          scrollRef={scrollRef}
          focusRunNumber={logsRunNumber}
          onQuote={canQuote ? setQuote : undefined}
          onOpenOutput={(run) => {
            openVisitIo(run.visitId ?? visit.id);
          }}
          onOpenLogs={(run) => {
            openLogs(run.runNumber);
          }}
          onOpenDetails={openVisitIo}
        />
      );
    }
    if (thread.loading) {
      return (
        <Stack direction="row" spacing={1} alignItems="center">
          <CircularProgress size={14} />
          <Typography variant="body2" color="text.secondary">
            Loading conversation…
          </Typography>
        </Stack>
      );
    }
    return (
      <Typography variant="body2" color="text.secondary">
        No conversation captured yet.
      </Typography>
    );
  })();

  const messageBox =
    replying || renderMessageBox ? (
      <Box sx={{ px: { xs: 1.5, md: 4 } }}>
        <Box sx={{ maxWidth: THREAD_COLUMN_WIDTH, mx: "auto" }}>
          {replying ? (
            <ConversationMessageBox data={conversation} agentName={step.title} />
          ) : (
            renderMessageBox?.({
              quote,
              onClearQuote: () => {
                setQuote(null);
              },
            })
          )}
        </Box>
      </Box>
    ) : null;

  return (
    <Box sx={{ flex: "1 0 auto", display: "flex", flexDirection: "column" }}>
      {banner ? (
        <Box
          sx={{
            px: { xs: 1.5, md: 3 },
            pt: { xs: 2, md: 2 },
            backgroundColor: "background.paper",
          }}
        >
          {banner}
        </Box>
      ) : null}
      <StepStatusLine
        ref={statusLineRef}
        step={statusStep}
        runs={runs}
        run={shownRun}
        onRunChange={(run) => {
          onNavigate({ run });
        }}
        menu={renderStepMenu(pageMenuActions)}
      />
      <StepPageTabs
        tabs={tabs}
        value={activeTab}
        visit={visit}
        artifactsCount={
          artifacts.status === "loaded" ? artifacts.artifacts.length : null
        }
        onChange={(next) => {
          onNavigate({ view: next });
        }}
        context={statusLineGone ? statusStep : null}
      />
      <Box
        {...stepTabPanelProps(activeTab)}
        sx={{ flex: "1 0 auto", display: "flex", flexDirection: "column" }}
      >
        {activeTab === "io" && visit ? (
          <StepIoTab key={visit.id} visit={visit} />
        ) : activeTab === "artifacts" && visit ? (
          <StepArtifactsTab visit={visit} data={artifacts} />
        ) : activeTab === "logs" ? (
          <StepLogsView
            stepName={step.title}
            runs={runs}
            loading={thread.loading}
            runNumber={logsRunNumber}
            filter={logFilter}
            onFilterChange={(filter) => {
              onNavigate({ filter });
            }}
            scrollRef={scrollRef}
            stickyTop={STEP_TABS_BAR_HEIGHT}
          />
        ) : (
          <ConversationScroller
            data={conversation}
            follow={conversationId !== null}
            scrollRef={scrollRef}
            pageScroll
            footer={messageBox}
            testId="step-thread-scroll"
            px={{ xs: 1.5, md: 4 }}
          >
            <Box
              sx={{
                maxWidth: THREAD_COLUMN_WIDTH,
                mx: "auto",
                pt: 3,
                pb: 6,
              }}
            >
              {thread.error ? (
                <Alert severity="error" sx={{ mb: 2 }}>
                  {thread.error}
                </Alert>
              ) : null}
              {body}
            </Box>
          </ConversationScroller>
        )}
      </Box>
    </Box>
  );
}

/**
 * Whether `target` has scrolled out of the top of `root` (under its sticky
 * tab bar), watched with an `IntersectionObserver` rather than a scroll
 * listener. Always `false` where the observer isn't available.
 */
function useScrolledAway(
  target: RefObject<HTMLElement | null>,
  root: RefObject<HTMLElement | null>,
): boolean {
  const [away, setAway] = useState(false);
  useEffect(() => {
    const element = target.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!entry) return;
        const rootTop = entry.rootBounds?.top ?? 0;
        setAway(
          !entry.isIntersecting && entry.boundingClientRect.top < rootTop,
        );
      },
      {
        root: root.current,
        rootMargin: `-${String(STEP_TABS_BAR_HEIGHT)}px 0px 0px 0px`,
      },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [target, root]);
  return away;
}

/** Changes when the visit moves or its latest attempt starts or settles. */
const conversationRefreshKey = (visit: NodeVisitContract | null) => {
  if (!visit) return null;
  const task = latestVisitTask(visit);
  return `${visit.status}:${task?.taskId ?? ""}:${task?.status ?? ""}`;
};
