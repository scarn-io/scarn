/** `useTask` polls a live Task while the tab is visible. */
import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { api, buildTask, projectId, resetApi } from "./tasks-test-support";

const { act, cleanup, renderHook } = await import("@testing-library/react");
const { useTask } = await import("./use-task");

const POLL_MS = 30;
const taskId = "019e9a92-b432-73e8-9341-3519156fa801";
let hidden = false;

function setHidden(value: boolean) {
  hidden = value;
  act(() => {
    document.dispatchEvent(new window.Event("visibilitychange"));
  });
}

async function flush() {
  await act(async () => {
    for (let index = 0; index < 10; index += 1) await Promise.resolve();
  });
}

async function advance(ms: number) {
  act(() => {
    jest.advanceTimersByTime(ms);
  });
  await flush();
}

describe("useTask polling", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    resetApi();
    hidden = false;
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => hidden,
    });
    api.taskDetail = {
      ...buildTask({ status: "running" }),
      errorJson: null,
      resultJson: null,
    };
  });

  afterEach(() => {
    jest.useRealTimers();
    cleanup();
    delete (document as { hidden?: boolean }).hidden;
  });

  test("polls a live Task while visible", async () => {
    renderHook(() => useTask(taskId, projectId, POLL_MS));
    await flush();
    expect(api.taskDetailRequests).toBe(1);

    await advance(POLL_MS);
    expect(api.taskDetailRequests).toBe(2);
    await advance(POLL_MS);
    expect(api.taskDetailRequests).toBe(3);
  });

  test("polls an ended step Task until its pipeline run settles", async () => {
    const ended = buildTask({ status: "succeeded" });
    api.taskDetail = { ...ended, pipelineRunStatus: "active" };
    const { result } = renderHook(() => useTask(taskId, projectId, POLL_MS));
    await flush();
    api.taskDetail = { ...ended, pipelineRunStatus: "succeeded" };
    await advance(POLL_MS);
    expect(result.current).toMatchObject({
      task: { pipelineRunStatus: "succeeded" },
    });
    await advance(POLL_MS * 2);
    expect(api.taskDetailRequests).toBe(2);
  });

  test("refreshing a terminal task into queued immediately reloads both resources and resumes polling", async () => {
    api.taskDetail = {
      ...buildTask({ status: "cancelled" }),
      errorJson: null,
      resultJson: null,
    };
    const { result } = renderHook(() => useTask(taskId, projectId, POLL_MS));
    await flush();
    expect(result.current.status).toBe("ready");
    await advance(POLL_MS * 2);
    expect(api.taskDetailRequests).toBe(1);
    api.taskDetail = {
      ...buildTask({ status: "queued" }),
      errorJson: null,
      resultJson: null,
    };
    act(() => {
      result.current.reload();
    });
    await flush();
    expect(api.taskDetailRequests).toBe(2);
    await advance(POLL_MS);
    expect(api.taskDetailRequests).toBe(3);
    expect(api.taskRunsRequests).toBe(api.taskDetailRequests);
  });

  test("a hidden tab skips due polls, then reloads once on becoming visible and resumes", async () => {
    renderHook(() => useTask(taskId, projectId, POLL_MS));
    await flush();
    expect(api.taskDetailRequests).toBe(1);

    setHidden(true);
    await advance(POLL_MS * 4);
    expect(api.taskDetailRequests).toBe(1);

    setHidden(false);
    await flush();
    expect(api.taskDetailRequests).toBe(2);
    await advance(POLL_MS);
    expect(api.taskDetailRequests).toBe(3);
  });

  test("mounting in a hidden tab waits until it becomes visible", async () => {
    hidden = true;
    const { result } = renderHook(() => useTask(taskId, projectId, POLL_MS));
    await advance(POLL_MS * 3);
    expect(api.taskDetailRequests).toBe(0);
    expect(result.current.status).toBe("loading");

    setHidden(false);
    await flush();
    expect(result.current.status).toBe("ready");
  });
});
