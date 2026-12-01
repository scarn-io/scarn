"use client";

/**
 * One page for every Task: its transcript (the step page's `StepTimeline`)
 * or its logs on the left, with the reply area pinned under the transcript,
 * and the Task's sidebar on the right from `lg` up. Below `lg`, a summary
 * bar stands in for the sidebar. The view and the logs' run live in the URL
 * (`?view=logs&run=N`); a Task without a transcript always shows its logs.
 */

import { Box, CircularProgress, Typography } from "@mui/material";
import {
  notFound,
  usePathname,
  useRouter,
  useSearchParams,
} from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { authClient } from "@/app/_lib/auth-client";
import { ConversationScroller } from "@/components/conversations/conversation-scroller";
import {
  buildStepPageHref,
  parseLogFilter,
  parseRunParam,
  parseStepView,
  type StepPagePatch,
} from "@/components/executions/execution-detail-params";
import { StepLogsView } from "@/components/executions/step-logs-view";
import type { StepThreadRun } from "@/components/executions/step-thread-model";
import { StepTimeline } from "@/components/executions/step-timeline-view";
import { taskKindHasTranscript } from "./task-display";
import { TaskReplyArea } from "./task-reply-area";
import { taskThreadRuns } from "./task-runs";
import { TaskSidebar, type TaskPageView } from "./task-sidebar";
import { TaskSummaryBar } from "./task-summary-bar";
import { useTaskPage, type TaskPageData } from "./use-task-page";

const TRANSCRIPT_MAX_WIDTH = 920;
const NO_VISITS: never[] = [];

export function TaskPage({
  taskId,
  projectId,
}: {
  taskId: string;
  projectId: string;
}) {
  const state = useTaskPage(taskId, projectId);

  if (state.status === "ready") {
    return <TaskPageBody data={state} />;
  }
  if (state.status === "error") {
    return (
      <Typography color="error" sx={{ m: 4 }}>
        {state.message}
      </Typography>
    );
  }
  if (state.status === "not-found") notFound();
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 2, m: 4 }}>
      <CircularProgress size={24} />
      <Typography color="text.secondary">Loading task…</Typography>
    </Box>
  );
}

function TaskPageBody({ data }: { data: TaskPageData }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const viewerUserId = authClient.useSession().data?.user.id ?? null;
  const hasTranscript = taskKindHasTranscript(data.task.kind);
  const view: TaskPageView =
    hasTranscript && parseStepView(searchParams) !== "logs"
      ? "transcript"
      : "logs";
  const logsRunNumber = parseRunParam(searchParams);
  const logFilter = parseLogFilter(searchParams);
  const threadRuns = useMemo(() => taskThreadRuns(data.runs), [data.runs]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [fullScreen, setFullScreen] = useState(false);

  const navigate = (patch: StepPagePatch) => {
    router.replace(buildStepPageHref(pathname, searchParams, patch), {
      scroll: false,
    });
  };
  const setView = (next: TaskPageView) => {
    navigate({ view: next === "transcript" ? "conversation" : "logs" });
  };
  const openLogs = (run: StepThreadRun) => {
    navigate({ view: "logs", run: run.runNumber });
  };

  const sidebarProps = {
    data,
    viewerUserId,
    view,
    onViewChange: setView,
    hasTranscript,
    onRetried: () => {
      navigate({ run: null });
    },
  };

  return (
    <Box
      sx={{
        flex: 1,
        minHeight: 0,
        display: "flex",
        flexDirection: { xs: "column", lg: "row" },
      }}
    >
      {fullScreen ? null : (
        <Box sx={{ display: { lg: "none" } }}>
          <TaskSummaryBar {...sidebarProps} />
        </Box>
      )}
      <Box
        component="section"
        aria-label={view === "transcript" ? "Transcript" : "Logs"}
        sx={{
          flex: 1,
          minWidth: 0,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
        }}
      >
        {view === "transcript" ? (
          <>
            <ConversationScroller
              data={data.conversation}
              follow={data.task.conversationId !== null}
              scrollRef={scrollRef}
              testId="task-transcript-scroll"
              px={{ xs: 1.5, md: 4 }}
            >
              <Box
                sx={{
                  maxWidth: TRANSCRIPT_MAX_WIDTH,
                  mx: "auto",
                  pt: 3,
                  pb: 6,
                }}
              >
                {threadRuns.length === 0 ? (
                  <Typography color="text.secondary">
                    This task hasn&apos;t run yet.
                  </Typography>
                ) : (
                  <StepTimeline
                    runs={threadRuns}
                    visits={NO_VISITS}
                    conversation={
                      data.task.conversationId ? data.conversation : null
                    }
                    scrollRef={scrollRef}
                    onOpenOutput={openLogs}
                    onOpenLogs={openLogs}
                    onOpenDetails={() => {}}
                    agentMessages="unworked"
                  />
                )}
              </Box>
            </ConversationScroller>
            <Box sx={{ flexShrink: 0, px: { xs: 1.5, md: 4 }, pb: 1.5 }}>
              <Box sx={{ maxWidth: TRANSCRIPT_MAX_WIDTH, mx: "auto" }}>
                <TaskReplyArea
                  reply={data.reply}
                  conversation={data.conversation}
                />
              </Box>
            </Box>
          </>
        ) : (
          <StepLogsView
            runs={threadRuns}
            loading={false}
            runNumber={logsRunNumber}
            onRunChange={(run) => {
              navigate({ run });
            }}
            filter={logFilter}
            onFilterChange={(filter) => {
              navigate({ filter });
            }}
            fullScreen={fullScreen}
            onFullScreenChange={setFullScreen}
          />
        )}
      </Box>
      {fullScreen ? null : (
        <Box sx={{ display: { xs: "none", lg: "flex" }, minHeight: 0 }}>
          <TaskSidebar {...sidebarProps} />
        </Box>
      )}
    </Box>
  );
}
