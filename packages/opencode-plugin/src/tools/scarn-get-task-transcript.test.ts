import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { workItemTestWorkspace } from "./_shared/work-item-test-workspace";
import { NOT_A_CHAT_MESSAGE } from "./_shared/task-read-support";
import { getTaskTranscript } from "./scarn-get-task-transcript";

type Call = { url: string; body: Record<string, unknown> };

function routedFetch(
  respond: (route: string, body: Record<string, unknown>) => Response,
): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl = ((url: string, init?: RequestInit) => {
    const body = JSON.parse(init?.body as string) as Record<string, unknown>;
    calls.push({ url, body });
    return Promise.resolve(respond(url.split("/").at(-1) ?? "", body));
  }) as unknown as typeof fetch;
  return { fetch: fetchImpl, calls };
}

const chatWorkspace = () =>
  workItemTestWorkspace({
    workItemId: null,
    grants: [],
    conversationId: "conversation-1",
  });

const line = (seq: number, stream: string, content: string) => ({
  seq,
  stream,
  ts: "2026-11-30T00:00:00.000Z",
  content,
  level: "info",
});

const taskWithRuns = (numbers: number[]) =>
  new Response(
    JSON.stringify({
      id: "task-1",
      runs: numbers.map((number) => ({ id: `run-${String(number)}`, number })),
    }),
  );

const linesFor = (runNumber: number) =>
  new Response(
    JSON.stringify({
      kind: "lines",
      taskRunId: `run-${String(runNumber)}`,
      runNumber,
      status: "succeeded",
      source: "archive",
      lines: [
        line(1, "worker", "worker noise"),
        line(2, "conversation", `hello from run ${String(runNumber)}`),
      ],
    }),
  );

describe("getTaskTranscript", () => {
  test.concurrent(
    "writes every run's conversation to .scarn/tasks/<taskId>/run-<n>.md",
    async () => {
      const workspacePath = await chatWorkspace();
      const { fetch, calls } = routedFetch((route, body) =>
        route === "task-reads"
          ? taskWithRuns([1, 2])
          : linesFor(body["runNumber"] as number),
      );

      const output = JSON.parse(
        await getTaskTranscript({ taskId: "task-1" }, workspacePath, fetch),
      ) as { taskId: string; runs: Record<string, unknown>[] };

      expect(output.taskId).toBe("task-1");
      expect(output.runs.map((run) => run["path"])).toEqual([
        ".scarn/tasks/task-1/run-1.md",
        ".scarn/tasks/task-1/run-2.md",
      ]);
      expect(output.runs[0]?.["status"]).toBe("succeeded");
      const written = await readFile(
        path.join(workspacePath, ".scarn/tasks/task-1/run-2.md"),
        "utf8",
      );
      expect(written).toContain("hello from run 2");
      expect(written).not.toContain("worker noise");
      expect(output.runs[1]?.["lineCount"]).toBe(written.trimEnd().split("\n").length);
      expect(calls.map((call) => call.url.split("/").at(-1))).toEqual([
        "task-reads",
        "task-log-reads",
        "task-log-reads",
      ]);
      expect(calls[1]?.body).toEqual({
        claimToken: "claim-1",
        taskId: "task-1",
        runNumber: 1,
      });
      expect(
        await readFile(
          path.join(workspacePath, ".scarn/tasks/.gitignore"),
          "utf8",
        ),
      ).toBe("*\n.*\n!.gitignore\n");
    },
  );

  test.concurrent("writes only the given runNumber", async () => {
    const workspacePath = await chatWorkspace();
    const { fetch, calls } = routedFetch(() => linesFor(3));

    const output = JSON.parse(
      await getTaskTranscript(
        { taskId: "task-1", runNumber: 3 },
        workspacePath,
        fetch,
      ),
    ) as { runs: Record<string, unknown>[] };

    expect(output.runs).toHaveLength(1);
    expect(output.runs[0]?.["path"]).toBe(".scarn/tasks/task-1/run-3.md");
    expect(calls).toHaveLength(1);
  });

  test.concurrent(
    "passes an unavailable transcript (read quota) through per run",
    async () => {
      const workspacePath = await chatWorkspace();
      const unavailable = {
        code: "LOG_READ_QUOTA_EXCEEDED",
        message: "This organization has used its log reads.",
      };
      const { fetch } = routedFetch((route, body) =>
        route === "task-reads"
          ? taskWithRuns([1, 2])
          : body["runNumber"] === 1
            ? new Response(
                JSON.stringify({
                  kind: "unavailable",
                  taskRunId: "run-1",
                  runNumber: 1,
                  status: "failed",
                  unavailable,
                }),
              )
            : linesFor(2),
      );

      const output = JSON.parse(
        await getTaskTranscript({ taskId: "task-1" }, workspacePath, fetch),
      ) as { runs: Record<string, unknown>[] };

      expect(output.runs[0]).toEqual({
        runNumber: 1,
        status: "failed",
        unavailable,
      });
      expect(output.runs[1]?.["path"]).toBe(".scarn/tasks/task-1/run-2.md");
    },
  );

  test.concurrent("returns a refused Task read as a message", async () => {
    const workspacePath = await chatWorkspace();
    const { fetch } = routedFetch(
      () => new Response(JSON.stringify({ title: "Not found" }), { status: 404 }),
    );

    expect(
      await getTaskTranscript({ taskId: "task-1" }, workspacePath, fetch),
    ).toContain("No such Task or run in this project (HTTP 404)");
  });

  test.concurrent("refuses outside a Chat", async () => {
    const workspacePath = await workItemTestWorkspace();
    const { fetch, calls } = routedFetch(() => new Response("{}"));

    expect(
      await getTaskTranscript({ taskId: "task-1" }, workspacePath, fetch),
    ).toBe(NOT_A_CHAT_MESSAGE);
    expect(calls).toHaveLength(0);
  });

  test.concurrent("refuses a runNumber that isn't a positive integer", async () => {
    const workspacePath = await chatWorkspace();
    const { fetch, calls } = routedFetch(() => new Response("{}"));

    expect(
      await getTaskTranscript(
        { taskId: "task-1", runNumber: 0 },
        workspacePath,
        fetch,
      ),
    ).toContain("`runNumber` must be a positive whole number");
    expect(calls).toHaveLength(0);
  });
});
