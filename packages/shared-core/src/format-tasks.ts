import type { GatheredTaskView } from "./gather-tasks";
import type {
  TaskDetail,
  TaskRunSummary,
  TaskSource,
  TaskStartedBy,
  TaskSummary,
  TaskSummaryPage,
  TaskWorkItemRef,
} from "./lib/task-api-types";
import { shortId } from "./lib/short-id";
import { formatTaskAccess, pendingGrantRequest } from "./task-access";
import { looseStatusGlyph } from "./lib/status-glyphs";
import { formatRunPlace } from "./run-place";

/** Text renderings for `tasks list` and `tasks view`. */

/** Names where a Task's instructions came from, in a few words. */
export function describeTaskSource(source: TaskSource): string {
  switch (source.kind) {
    case "step_definition":
      return `step ${source.key} v${String(source.version)}`;
    case "prompt":
      return `prompt "${source.promptPreview}"`;
    case "code":
      return source.name === null ? "code" : `code ${source.name}`;
    case "mcp_tool":
      return source.name === null ? "MCP tool" : `MCP tool ${source.name}`;
  }
}

/**
 * Who started a Task, in a few words; `null` for the system. A scheduled
 * Task reads `scheduled: <automation>/<ruleKey>`, with `(removed)` once the
 * rule is gone and the person for Run now.
 */
export function describeStartedBy(startedBy: TaskStartedBy): string | null {
  switch (startedBy.kind) {
    case "user":
      return startedBy.username ?? startedBy.userId;
    case "automation":
      return `automation ${startedBy.key}`;
    case "schedule": {
      const removed = startedBy.schedule.removed ? " (removed)" : "";
      const user =
        startedBy.user === null
          ? ""
          : ` run now by ${startedBy.user.username ?? startedBy.user.userId}`;
      return `scheduled: ${startedBy.key}/${startedBy.schedule.key}${removed}${user}`;
    }
    case "integration":
      return `integration ${startedBy.provider}`;
    case "system":
      return null;
  }
}

function describeWorkItem(workItem: TaskWorkItemRef | null): string {
  return workItem === null
    ? "no work item"
    : `${workItem.platformKey}  ${workItem.title}`;
}

/** Pretty-printed JSON, indented under a heading. */
// eslint-disable-next-line local/no-unknown-parameter-type -- the API types its JSON columns as unknown; this only stringifies them
export function indentJson(value: unknown, prefix: string): string[] {
  return JSON.stringify(value, null, 2)
    .split("\n")
    .map((line) => `${prefix}${line}`);
}

function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${String(seconds)}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${String(minutes)}m ${String(seconds % 60)}s`;
  return `${String(Math.floor(minutes / 60))}h ${String(minutes % 60)}m`;
}

function describeSummaryTiming(task: TaskSummary): string {
  const run =
    task.latestRun === null ? "no runs yet" : formatRunPlace(task.latestRun);
  const duration =
    task.durationMs === null ? "" : `  took ${formatDuration(task.durationMs)}`;
  return `${run}${duration}  created ${task.createdAt}`;
}

export function formatTaskList(page: TaskSummaryPage): string {
  const { tasks } = page;
  if (tasks.length === 0) return "No Tasks match.";

  const lines = [`Tasks (${String(tasks.length)} shown), newest first`];
  for (const task of tasks) {
    lines.push(
      `  ${looseStatusGlyph(task.status)} ${shortId(task.id)}  ${task.kind}  ${describeTaskSource(task.source)}  ${describeWorkItem(task.workItem)}`,
    );
    lines.push(
      `      ${task.id}  ${task.status}  ${describeSummaryTiming(task)}`,
    );
    if (task.pipelineRunId !== null) {
      lines.push(
        `      pipeline run ${task.pipelineRunId}${task.nodeId === null ? "" : ` at step ${task.nodeId}`}`,
      );
    }
    if (task.startedBy.kind === "schedule") {
      lines.push(
        `      ${describeStartedBy(task.startedBy) ?? ""}${task.scheduledFor === null ? "" : ` for ${task.scheduledFor}`}`,
      );
    }
    if (task.latest !== null) {
      lines.push(
        `      latest ${task.latest.kind}: ${firstLine(task.latest.text)}`,
      );
    }
  }
  if (page.nextCursor !== null) {
    lines.push("  … more Tasks; raise --limit or narrow the filters");
  }
  lines.push("", `→ scarn tasks view ${tasks[0]?.id ?? "<taskId>"}`);
  return lines.join("\n");
}

function firstLine(text: string): string {
  const [first = "", ...rest] = text.split("\n");
  return rest.length === 0 ? first : `${first} …`;
}

/** One line per run: turn and attempt, status, ids and timing. */
export function describeRunRow(run: TaskRunSummary): string {
  const timing =
    run.completedAt !== null
      ? `finished ${run.completedAt}`
      : run.startedAt !== null
        ? `started ${run.startedAt}`
        : `created ${run.createdAt}`;
  return `${formatRunPlace(run)} ${looseStatusGlyph(run.status)} ${run.status}  ${run.id}  ${timing}`;
}

function headerLines(task: TaskDetail): string[] {
  const lines = [
    `Task ${task.id}  ${looseStatusGlyph(task.status)} ${task.status}`,
    `Kind:         ${task.kind}${task.name === null ? "" : `  ${task.name}`}`,
    `Source:       ${describeTaskSource(task.source)}`,
    `Work item:    ${task.workItem === null ? "none" : `${describeWorkItem(task.workItem)}  ${task.workItem.id}`}`,
  ];
  if (task.source.kind === "step_definition") {
    lines.push(`Step def:     ${task.source.stepDefinitionId}`);
  }
  if (task.pipelineRunId !== null) {
    lines.push(
      `Pipeline run: ${task.pipelineRunId}${task.nodeId === null ? "" : ` at step ${task.nodeId}`}`,
    );
  }
  lines.push(
    `Config:       ${task.taskExecutionConfigId ?? "the repo's own config"}`,
  );
  if (task.maxTurns !== null) {
    lines.push(`Max turns:    ${String(task.maxTurns)}`);
  }
  const startedBy = describeStartedBy(task.startedBy);
  if (startedBy !== null) {
    lines.push(`Started by:   ${startedBy}`);
  }
  if (task.scheduledFor !== null) {
    lines.push(`Scheduled:    for ${task.scheduledFor}`);
  }
  if (task.waitingOn.length > 0) {
    lines.push(
      `Waiting on:   ${task.waitingOn.map((person) => person.username ?? person.userId).join(", ")}`,
    );
  }
  if (task.conversationId !== null) {
    lines.push(`Conversation: ${task.conversationId}`);
  }
  lines.push(
    `Created:      ${task.createdAt}`,
    `Updated:      ${task.updatedAt}`,
  );
  return lines;
}

// eslint-disable-next-line local/no-unknown-parameter-type -- the API types its JSON columns as unknown; this only stringifies them
function jsonSection(title: string, value: unknown): string[] {
  if (value === null || value === undefined) return [];
  return ["", `${title}:`, ...indentJson(value, "  ")];
}

export function formatTaskView(gathered: GatheredTaskView): string {
  const { task, runs } = gathered;
  const lines = [
    ...headerLines(task),
    ...jsonSection("Input", task.inputJson),
    ...jsonSection("Result", task.resultJson),
    ...jsonSection("Error", task.errorJson),
    ...formatTaskAccess(gathered),
    "",
  ];

  if (runs.status === "unavailable") {
    lines.push(`Runs: unavailable (${runs.reason})`);
  } else if (runs.data.length === 0) {
    lines.push("Runs: none yet");
  } else {
    lines.push(`Runs (${String(runs.data.length)}), oldest first:`);
    for (const run of runs.data) lines.push(`  ${describeRunRow(run)}`);
  }

  if (task.previousTaskId !== null) {
    lines.push("", "Earlier Tasks of this step, newest first:");
    for (const previous of gathered.previousTasks) {
      lines.push(
        `  ${looseStatusGlyph(previous.status)} ${previous.id}  ${previous.status}  created ${previous.createdAt}`,
      );
    }
    if (gathered.previousTasksCutOff !== null) {
      lines.push(`  … ${gathered.previousTasksCutOff}`);
    }
  }

  lines.push("", ...taskViewHints(gathered));
  return lines.join("\n");
}

/** The latest run's logs and detail, and the step's message thread when a
 * pipeline run created the Task. */
function taskViewHints(gathered: GatheredTaskView): string[] {
  const { task } = gathered;
  const latest =
    gathered.runs.status === "loaded" ? gathered.runs.data.at(-1) : undefined;
  const hints =
    latest === undefined
      ? []
      : [`→ scarn logs ${latest.id}`, `→ scarn task-runs view ${latest.id}`];
  if (task.pipelineRunId !== null && task.nodeId !== null) {
    hints.push(
      `→ scarn runs thread ${task.pipelineRunId} --step ${task.nodeId}`,
    );
  }
  if (
    gathered.grantRequests.status === "loaded" &&
    pendingGrantRequest(gathered.grantRequests.data) !== undefined
  ) {
    hints.push(`→ scarn tasks access ${task.id} --approve`);
  }
  if (hints.length === 0) hints.push(`→ scarn tasks list`);
  return hints;
}
