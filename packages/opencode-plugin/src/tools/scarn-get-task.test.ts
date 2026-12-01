import { describe, expect, test } from "bun:test";
import { workItemTestWorkspace } from "./_shared/work-item-test-workspace";
import {
  NO_TASK_READ_API_MESSAGE,
  NOT_A_CHAT_MESSAGE,
} from "./_shared/task-read-support";
import { getTask } from "./scarn-get-task";

type Call = { url: string; init: RequestInit | undefined };

function fakeFetch(response: Response): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl = ((url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve(response);
  }) as unknown as typeof fetch;
  return { fetch: fetchImpl, calls };
}

const chatWorkspace = (overrides: Record<string, unknown> = {}) =>
  workItemTestWorkspace({
    workItemId: null,
    grants: [],
    conversationId: "conversation-1",
    ...overrides,
  });

describe("getTask", () => {
  test.concurrent(
    "posts the claim token and Task id to the run's task-reads route",
    async () => {
      const workspacePath = await chatWorkspace();
      const task = { id: "task-1", name: "Fix it", runs: [] };
      const { fetch, calls } = fakeFetch(new Response(JSON.stringify(task)));

      const output = await getTask({ taskId: "task-1" }, workspacePath, fetch);

      expect(JSON.parse(output)).toEqual(task);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toBe(
        "http://api.test/api/task-runs/task-run-1/task-reads",
      );
      expect(calls[0]?.init?.method).toBe("POST");
      expect(JSON.parse(calls[0]?.init?.body as string)).toEqual({
        claimToken: "claim-1",
        taskId: "task-1",
      });
    },
  );

  test.concurrent("refuses outside a Chat", async () => {
    const workspacePath = await workItemTestWorkspace();
    const { fetch, calls } = fakeFetch(new Response("{}"));

    expect(await getTask({ taskId: "task-1" }, workspacePath, fetch)).toBe(
      NOT_A_CHAT_MESSAGE,
    );
    expect(calls).toHaveLength(0);
  });

  test.concurrent("refuses without API access", async () => {
    const workspacePath = await chatWorkspace({ api: null });
    const { fetch, calls } = fakeFetch(new Response("{}"));

    expect(await getTask({ taskId: "task-1" }, workspacePath, fetch)).toBe(
      NO_TASK_READ_API_MESSAGE,
    );
    expect(calls).toHaveLength(0);
  });

  test.concurrent("refuses a missing or malformed Task id", async () => {
    const workspacePath = await chatWorkspace();
    const { fetch, calls } = fakeFetch(new Response("{}"));

    expect(await getTask({}, workspacePath, fetch)).toContain(
      "`taskId` must be a Task id",
    );
    expect(
      await getTask({ taskId: "../other" }, workspacePath, fetch),
    ).toContain("`taskId` must be a Task id");
    expect(calls).toHaveLength(0);
  });

  test.concurrent.each([
    [403, "refused (HTTP 403)"],
    [404, "No such Task or run in this project (HTTP 404)"],
    [409, "no longer holds its claim"],
    [500, "Reading the Task failed (HTTP 500)"],
  ])("returns a readable message for HTTP %d", async (status, expected) => {
    const workspacePath = await chatWorkspace();
    const { fetch } = fakeFetch(
      new Response(JSON.stringify({ title: "Nope", detail: "because" }), {
        status,
      }),
    );

    const output = await getTask({ taskId: "task-1" }, workspacePath, fetch);

    expect(output).toContain(expected);
  });

  test.concurrent("returns a network failure as a message", async () => {
    const workspacePath = await chatWorkspace();
    const failingFetch = (() =>
      Promise.reject(new Error("connection refused"))) as unknown as typeof fetch;

    expect(
      await getTask({ taskId: "task-1" }, workspacePath, failingFetch),
    ).toBe("Reading the Task failed: connection refused");
  });
});
