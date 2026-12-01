import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { installDom } from "@/tests/support/install-dom";
import type { StepThreadRun } from "./step-thread-model";

installDom();

const useTaskRunLogsMock = mock((taskRunId: string | null) => {
  void taskRunId;
  return {
    lines: [],
    conversationEvents: [],
    loading: false,
    complete: true,
    error: "",
  };
});

void mock.module("./use-task-run-logs", () => ({
  useTaskRunLogs: useTaskRunLogsMock,
}));
void mock.module("./run-artifacts-card", () => ({
  RunArtifactsCard: () => null,
}));

const { FoldedWork, foldedWorkLabel, runDividerLabel } =
  await import("./step-timeline-parts");

afterEach(() => {
  cleanup();
  useTaskRunLogsMock.mockClear();
});

const run = {
  taskRunId: "t1",
  previousTaskRunId: null,
  status: "succeeded",
  createdAt: "2026-01-01T12:00:00.000Z",
  messages: [],
  sessionRestored: null,
  runNumber: 1,
  visitId: "v1",
  attemptNumber: 1,
  startedAt: "2026-01-01T12:00:00.000Z",
  completedAt: "2026-01-01T12:04:00.000Z",
  workBranch: null,
} as unknown as StepThreadRun;

describe("FoldedWork", () => {
  test("reads the run's logs only once shown", () => {
    let open = false;
    const view = render(
      <FoldedWork
        run={run}
        nowMs={0}
        open={open}
        onToggle={(next) => {
          open = next;
        }}
        onOpenLogs={() => {}}
      />,
    );
    expect(view.getByText(/Worked for 4m/)).toBeTruthy();
    expect(useTaskRunLogsMock).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole("button", { expanded: false }));
    expect(open).toBe(true);
    view.rerender(
      <FoldedWork
        run={run}
        nowMs={0}
        open={open}
        onToggle={() => {}}
        onOpenLogs={() => {}}
      />,
    );
    expect(useTaskRunLogsMock).toHaveBeenCalled();
    expect(useTaskRunLogsMock.mock.calls[0]?.[0]).toBe("t1");
  });
});

describe("labels", () => {
  test("a stopped run's folded line says so", () => {
    expect(foldedWorkLabel({ ...run, status: "cancelled" }, 0)).toMatch(
      / · stopped$/,
    );
  });

  test("the divider names a failed run's status, not a succeeded one's", () => {
    expect(runDividerLabel("Re-run", run)).not.toMatch(/done/);
    expect(runDividerLabel("Re-run", { ...run, status: "failed" })).toMatch(
      / · failed$/,
    );
  });
});
