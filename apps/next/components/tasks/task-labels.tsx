/** Shared display pieces for Tasks: status chip and source label. */
import { Chip, type ChipProps } from "@mui/material";
import { assertNever } from "@scarn/core/lib/assert-never";
import { StatusGlyph } from "@/components/common/status-glyph";
import type { TaskStatus, TaskSummary } from "./task-api";

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  waiting_for_concurrency_slot: "Waiting for slot",
  waiting_for_work: "Waiting for work",
  waiting_for_turn: "Waiting for turn",
  waiting_for_person: "Waiting for person",
  queued: "Queued",
  running: "Running",
  succeeded: "Succeeded",
  failed: "Failed",
  cancelled: "Cancelled",
};

const STATUS_COLORS: Record<TaskStatus, ChipProps["color"]> = {
  waiting_for_concurrency_slot: "default",
  waiting_for_work: "default",
  waiting_for_turn: "default",
  waiting_for_person: "warning",
  queued: "default",
  running: "info",
  succeeded: "success",
  failed: "error",
  cancelled: "default",
};

export function TaskStatusChip({ status }: { status: TaskStatus }) {
  const kind =
    status === "running"
      ? "inProgress"
      : status === "waiting_for_person"
        ? "waitingOnPerson"
        : status === "queued" ||
            status === "waiting_for_concurrency_slot" ||
            status === "waiting_for_work" ||
            status === "waiting_for_turn"
          ? "queued"
          : undefined;

  return (
    <Chip
      size="small"
      variant="outlined"
      color={STATUS_COLORS[status]}
      label={TASK_STATUS_LABELS[status]}
      icon={
        kind ? (
          <span style={{ display: "inline-flex" }}>
            <StatusGlyph kind={kind} size={16} />
          </span>
        ) : undefined
      }
    />
  );
}

export function taskSourceLabel(source: TaskSummary["source"]): string {
  switch (source.kind) {
    case "step_definition":
      return `${source.name} (${source.key} v${String(source.version)})`;
    case "code":
      return source.name ?? "Code step";
    case "mcp_tool":
      return source.name ?? "MCP tool";
    case "prompt":
      return source.promptPreview
        ? `Prompt: ${source.promptPreview}`
        : "Prompt";
    default:
      return assertNever(source);
  }
}
