/**
 * A failed or cancelled standalone Task offers a retry to a viewer who can
 * write executions; a pipeline step's Task points at its pipeline instead.
 */
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import {
  api,
  buildTask,
  buildTaskRun,
  projectId,
  resetApi,
  withProjectRoute,
} from "./tasks-test-support";

let search = "";

void mock.module("next/navigation", () => ({
  useRouter: () => ({
    push: () => {},
    replace: (href: string) => {
      search = href.split("?")[1] ?? "";
    },
    refresh: () => {},
    prefetch: () => {},
  }),
  usePathname: () => "/alice/demo/runs/tasks/x",
  useSearchParams: () => new URLSearchParams(search),
  notFound: () => {
    throw new Error("notFound");
  },
}));

const { act, cleanup, fireEvent, render, waitFor } =
  await import("@testing-library/react");
const { TaskPage } = await import("./task-page");

const taskId = "019e9a92-b432-73e8-9341-3519156fa801";

const renderView = async (permissions: string[] = [], isMember = true) =>
  await act(async () =>
    render(
      await withProjectRoute(
        <TaskPage taskId={taskId} projectId={projectId} />,
        permissions,
        isMember,
      ),
    ),
  );

describe("TaskPage retry", () => {
  beforeEach(() => {
    resetApi();
    search = "";
    api.taskDetail = {
      ...buildTask({ status: "failed", kind: "code" }),
      errorJson: null,
      resultJson: null,
    };
    api.taskRuns = [buildTaskRun()];
  });
  afterEach(cleanup);

  test("submits the expected latest run once, disables while pending, refreshes and selects the new attempt", async () => {
    let finish!: () => void;
    api.retry = () =>
      new Promise((resolve) => {
        finish = () => {
          resolve({ data: { taskId, taskRunId: null }, error: null });
        };
      });
    const view = await renderView(["executions:write"]);
    await waitFor(() => {
      expect(view.getByRole("button", { name: "Retry task" })).toBeTruthy();
    });
    fireEvent.click(view.getByRole("combobox", { name: "Logs run" }));
    fireEvent.keyDown(view.getByRole("combobox", { name: "Logs run" }), {
      key: "ArrowDown",
    });
    const option = await view.findByRole("option", { name: /Run 1/ });
    fireEvent.click(option);
    fireEvent.click(view.getByRole("button", { name: "Retry task" }));
    expect(
      view.getByRole("button", { name: "Retrying…" }).hasAttribute("disabled"),
    ).toBe(true);
    fireEvent.click(view.getByRole("button", { name: "Retrying…" }));
    expect(api.retryBodies).toEqual([
      { expectedLatestRunId: buildTaskRun().id },
    ]);
    api.taskDetail = {
      ...buildTask({ status: "queued", kind: "code" }),
      errorJson: null,
      resultJson: null,
    };
    api.taskRuns = [
      buildTaskRun(),
      buildTaskRun({
        id: parseUuidV7("019e9a92-b432-73e8-9341-3519156fa812"),
        number: 2,
        reason: "retry",
        status: "queued",
      }),
    ];
    act(() => {
      finish();
    });
    await waitFor(() => {
      expect(
        view.getByRole("combobox", { name: "Logs run" }).textContent,
      ).toContain("Run 2");
    });
    expect(api.taskDetailRequests).toBe(2);
    expect(api.taskRunsRequests).toBe(2);
    expect(view.queryByRole("button", { name: "Retry task" })).toBeNull();
  });

  test.each(["failed", "timeout", "abandoned", "cancelled"] as const)(
    "offers retry for a failed task with a %s run",
    async (status) => {
      api.taskRuns = [buildTaskRun({ status })];
      const view = await renderView(["executions:write"]);
      expect(
        await view.findByRole("button", { name: "Retry task" }),
      ).toBeTruthy();
    },
  );

  test.each([false, true])(
    "retries cancelled tasks with nullable latest run (yielded=%s)",
    async (yielded) => {
      api.taskDetail = {
        ...buildTask({ status: "cancelled" }),
        errorJson: null,
        resultJson: null,
      };
      api.taskRuns = yielded ? [buildTaskRun({ status: "yielded" })] : [];
      const view = await renderView(["executions:write"]);
      fireEvent.click(await view.findByRole("button", { name: "Retry task" }));
      await waitFor(() => {
        expect(api.retryBodies).toEqual([
          { expectedLatestRunId: yielded ? buildTaskRun().id : null },
        ]);
      });
    },
  );

  test.each(["running", "succeeded", "waiting_for_person", "queued"] as const)(
    "hides retry for a %s task",
    async (status) => {
      api.taskDetail = {
        ...buildTask({ status }),
        errorJson: null,
        resultJson: null,
      };
      const view = await renderView(["executions:write"]);
      await view.findAllByRole("heading", { name: "Implement" });
      expect(view.queryByRole("button", { name: "Retry task" })).toBeNull();
    },
  );

  test.each([null, "yielded", "succeeded", "running"] as const)(
    "hides retry for failed task with unsupported latest run %s",
    async (status) => {
      api.taskRuns = status ? [buildTaskRun({ status })] : [];
      const view = await renderView(["executions:write"]);
      await view.findAllByRole("heading", { name: "Implement" });
      expect(view.queryByRole("button", { name: "Retry task" })).toBeNull();
    },
  );

  test.each([true, false])(
    "hides write actions for readonly/public viewers (member=%s)",
    async (isMember) => {
      const view = await renderView(
        isMember ? ["executions:read"] : ["executions:write"],
        isMember,
      );
      await view.findAllByRole("heading", { name: "Implement" });
      expect(view.queryByRole("button", { name: "Retry task" })).toBeNull();
      expect(api.retryBodies).toEqual([]);
    },
  );

  test("pipeline tasks link to the existing rerun flow without calling retry", async () => {
    api.taskDetail = {
      ...buildTask({ status: "failed", pipelineRunId: parseUuidV7(taskId) }),
      errorJson: null,
      resultJson: null,
    };
    const view = await renderView(["executions:write"]);
    const link = await view.findByRole("link", { name: "Re-run in pipeline" });
    expect(link.getAttribute("href")).toBe(`/alice/demo/runs/${taskId}`);
    expect(view.queryByRole("button", { name: "Retry task" })).toBeNull();
    expect(api.retryBodies).toEqual([]);
  });

  test.each([
    ["TASK_RETRY_STALE_RUN", "This task changed"],
    ["TASK_NOT_RETRYABLE", "This task changed"],
    ["Scarn.ConcurrencyGroupFull", "concurrency group is full"],
    ["UNKNOWN", "Could not retry"],
  ])(
    "shows actionable %s errors with a refresh action",
    async (code, message) => {
      api.retry = () =>
        Promise.resolve({
          data: { taskId, taskRunId: null },
          error: { value: { code } },
        });
      const view = await renderView(["executions:write"]);
      fireEvent.click(await view.findByRole("button", { name: "Retry task" }));
      await waitFor(() => {
        expect(view.getByRole("alert").textContent).toContain(message);
      });
      expect(
        view
          .getByRole("button", { name: "Retry task" })
          .hasAttribute("disabled"),
      ).toBe(false);
      fireEvent.click(view.getByRole("button", { name: "Refresh task" }));
      await waitFor(() => {
        expect(api.taskDetailRequests).toBe(2);
      });
    },
  );
});
