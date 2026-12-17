"use client";

/**
 * The Task page's sidebar, styled like the work item page's Properties
 * panel: a back link, the Task's title and status, the Transcript | Logs
 * switch, the Task controls (Cancel, Finish, Retry), a chat's repo, commit
 * and Delete, its properties and its access. `TaskSidebarContent` is also
 * what the summary bar's Details sheet shows below `lg`.
 */

import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import {
  Box,
  Chip,
  Link as MuiLink,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import Link from "next/link";
import type { ReactNode } from "react";
import type { TaskRunSummaryContract } from "@scarn/api/frontend-contracts";
import { PropertyRow } from "@/components/common/property-row";
import { formatDateTime } from "@/components/executions/format-datetime";
import { useProjectPath } from "@/components/project-route-context";
import { useRunsBackTarget } from "@/components/runs/runs-back-target";
import { TaskAccessSection } from "./task-access-section";
import { TaskChatExtras } from "./task-chat-extras";
import { TaskConcurrencySection } from "./task-concurrency-section";
import { TaskControls } from "./task-controls";
import { taskDisplayName, taskKindLabel } from "./task-display";
import { TaskStatusChip } from "./task-labels";
import { TaskWaitingReason } from "./task-waiting-reason";
import { taskStartedByText, type TaskPageData } from "./use-task-page";

export const TASK_SIDEBAR_WIDTH = 340;

export type TaskPageView = "transcript" | "logs";

const RUN_STATUS_LABELS: Record<TaskRunSummaryContract["status"], string> = {
  pending: "pending",
  queued: "queued",
  running: "running",
  succeeded: "succeeded",
  failed: "failed",
  timeout: "timed out",
  abandoned: "abandoned",
  cancelled: "cancelled",
  skipped: "skipped",
  yielded: "handed over",
};

export type TaskSidebarProps = {
  data: TaskPageData;
  viewerUserId: string | null;
  view: TaskPageView;
  onViewChange: (view: TaskPageView) => void;
  hasTranscript: boolean;
  onRetried: () => void;
};

export function TaskTitleBlock({ task }: { task: TaskPageData["task"] }) {
  return (
    <Stack spacing={1}>
      <Typography
        variant="h1"
        sx={{
          fontSize: "1.1rem",
          fontWeight: 600,
          lineHeight: 1.35,
          overflowWrap: "anywhere",
        }}
      >
        {taskDisplayName(task)}
      </Typography>
      <TaskStatusChips task={task} />
    </Stack>
  );
}

export function TaskStatusChips({ task }: { task: TaskPageData["task"] }) {
  return (
    <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
      <TaskStatusChip status={task.status} />
      {task.waitingOnYou ? (
        <Chip size="small" color="warning" label="Waiting on you" />
      ) : null}
    </Stack>
  );
}

export function TaskViewSwitch({
  view,
  onViewChange,
  hasTranscript,
  fullWidth = true,
}: {
  view: TaskPageView;
  onViewChange: (view: TaskPageView) => void;
  hasTranscript: boolean;
  fullWidth?: boolean;
}) {
  return (
    <ToggleButtonGroup
      exclusive
      fullWidth={fullWidth}
      size="small"
      value={view}
      aria-label="View"
      onChange={(_event, next: TaskPageView | null) => {
        if (next) onViewChange(next);
      }}
    >
      <ToggleButton value="transcript" disabled={!hasTranscript}>
        Transcript
      </ToggleButton>
      <ToggleButton value="logs">Logs</ToggleButton>
    </ToggleButtonGroup>
  );
}

function SectionHeading({ children }: { children: ReactNode }) {
  return (
    <Typography
      component="h2"
      variant="body2"
      sx={{ fontWeight: 600, color: "text.secondary" }}
    >
      {children}
    </Typography>
  );
}

/** A Slack chat reads "Started from Slack by <name> in #<channel>", linking to the thread. */
function TaskStartedBy({
  task,
  viewerUserId,
}: {
  task: TaskPageData["task"];
  viewerUserId: string | null;
}) {
  const { startedBy } = task;
  if (startedBy.kind === "integration" && startedBy.slack) {
    const { senderName, channelId, channelName, permalink } = startedBy.slack;
    return (
      <Typography
        variant="body2"
        data-testid="task-started-by"
        sx={{ overflowWrap: "anywhere" }}
      >
        <MuiLink
          href={permalink}
          target="_blank"
          rel="noopener noreferrer"
          underline="hover"
        >
          Started from Slack
        </MuiLink>
        {senderName ? ` by ${senderName}` : ""}
        {` in #${channelName ?? channelId}`}
      </Typography>
    );
  }
  return (
    <Typography variant="body2" data-testid="task-started-by">
      {taskStartedByText(task, viewerUserId)}
    </Typography>
  );
}

function TaskProperties({
  data,
  viewerUserId,
}: {
  data: TaskPageData;
  viewerUserId: string | null;
}) {
  const projectPath = useProjectPath();
  const { task, runs } = data;
  const latestRun = runs.at(-1);

  return (
    <Stack spacing={1.5} data-testid="task-properties">
      <SectionHeading>Properties</SectionHeading>
      <PropertyRow label="Kind">
        <Typography variant="body2">{taskKindLabel(task.kind)}</Typography>
      </PropertyRow>
      {task.workItem ? (
        <PropertyRow label="Work item">
          <MuiLink
            component={Link}
            href={projectPath("work-items", task.workItem.id)}
            underline="hover"
            variant="body2"
            sx={{ display: "block", overflowWrap: "anywhere" }}
          >
            {task.workItem.platformKey} {task.workItem.title}
          </MuiLink>
        </PropertyRow>
      ) : null}
      {data.stepHref ? (
        <PropertyRow label="Pipeline step">
          <MuiLink
            component={Link}
            href={data.stepHref}
            underline="hover"
            variant="body2"
            sx={{ overflowWrap: "anywhere" }}
          >
            {task.nodeId ?? "Step"}
          </MuiLink>
        </PropertyRow>
      ) : null}
      {task.repoConversation ? (
        <PropertyRow label="Chat">
          <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
            {task.repoConversation.title}
          </Typography>
        </PropertyRow>
      ) : null}
      <PropertyRow label="Started by">
        <TaskStartedBy task={task} viewerUserId={viewerUserId} />
      </PropertyRow>
      <PropertyRow label="Created">
        <Typography variant="body2">
          {formatDateTime(task.createdAt)}
        </Typography>
      </PropertyRow>
      <PropertyRow label="Runs">
        <Typography variant="body2">
          {runs.length}
          {latestRun ? (
            <Box component="span" sx={{ color: "text.secondary" }}>
              {" · latest "}
              {RUN_STATUS_LABELS[latestRun.status]}
            </Box>
          ) : null}
        </Typography>
      </PropertyRow>
    </Stack>
  );
}

/** Everything under the back link; `showSwitch` is off where a bar shows it. */
export function TaskSidebarContent({
  data,
  viewerUserId,
  view,
  onViewChange,
  hasTranscript,
  onRetried,
  showSwitch = true,
}: TaskSidebarProps & { showSwitch?: boolean }) {
  return (
    <Stack spacing={3}>
      <TaskTitleBlock task={data.task} />
      <TaskWaitingReason task={data.task} runs={data.runs} />
      {showSwitch ? (
        <TaskViewSwitch
          view={view}
          onViewChange={onViewChange}
          hasTranscript={hasTranscript}
        />
      ) : null}
      <TaskControls data={data} onRetried={onRetried} />
      <TaskConcurrencySection task={data.task} />
      <TaskChatExtras data={data.conversation} />
      <TaskProperties data={data} viewerUserId={viewerUserId} />
      <TaskAccessSection task={data.task} />
    </Stack>
  );
}

export function TaskBackLink() {
  const back = useRunsBackTarget();
  return (
    <MuiLink
      component={Link}
      href={back.href}
      underline="hover"
      color="text.secondary"
      variant="body2"
      sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}
    >
      <ArrowBackIcon sx={{ fontSize: 16 }} />
      {back.label}
    </MuiLink>
  );
}

export function TaskSidebar(props: TaskSidebarProps) {
  return (
    <Stack
      component="aside"
      aria-label="Task"
      spacing={2}
      sx={(theme) => ({
        width: TASK_SIDEBAR_WIDTH,
        flexShrink: 0,
        minHeight: 0,
        overflowY: "auto",
        borderLeft: `1px solid ${theme.palette.divider}`,
        px: 3,
        py: 2.5,
      })}
    >
      <Box>
        <TaskBackLink />
      </Box>
      <TaskSidebarContent {...props} />
    </Stack>
  );
}
