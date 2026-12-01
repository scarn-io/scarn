/**
 * Every Task's run page is the Task page, with no run header above it.
 */
import { afterEach, describe, expect, mock, test } from "bun:test";
import { projectId } from "@/components/tasks/tasks-test-support";
import { id } from "./runs-list-fixtures";

const taskId = id("801");

void mock.module("@/components/tasks/task-page", () => ({
  TaskPage: ({
    taskId: shownTask,
    projectId: shownProject,
  }: {
    taskId: string;
    projectId: string;
  }) => (
    <div data-testid="task-page" data-project={shownProject}>
      {shownTask}
    </div>
  ),
}));

const { cleanup, render } = await import("@testing-library/react");
const { RunTaskPage } = await import("./run-pages");

describe("RunTaskPage", () => {
  afterEach(() => {
    cleanup();
  });

  test("opens the Task page, without a run header", () => {
    const view = render(<RunTaskPage projectId={projectId} taskId={taskId} />);

    const pane = view.getByTestId("task-page");
    expect(pane.textContent).toBe(taskId);
    expect(pane.getAttribute("data-project")).toBe(projectId);
    expect(view.queryByTestId("run-header")).toBeNull();
  });
});
