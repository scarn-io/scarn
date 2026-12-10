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

type Place = { turn: number; attempt: number };

const runId = ({ turn, attempt }: Place) =>
  `run-${String(turn)}-${String(attempt)}`;

const taskWithRuns = (places: Place[]) =>
  new Response(
    JSON.stringify({
      id: "task-1",
      runs: places.map((place) => ({ id: runId(place), ...place })),
    }),
  );

const placeOf = (body: Record<string, unknown>): Place => ({
  turn: body["turn"] as number,
  attempt: body["attempt"] as number,
});

const linesFor = (place: Place) =>
  new Response(
    JSON.stringify({
      kind: "lines",
      taskRunId: runId(place),
      ...place,
      status: "succeeded",
      source: "archive",
      lines: [
        line(1, "worker", "worker noise"),
        line(2, "conversation", `hello from ${runId(place)}`),
      ],
    }),
  );

const FIRST = { turn: 1, attempt: 1 };
const RETRY = { turn: 1, attempt: 2 };

describe("getTaskTranscript", () => {
  test.concurrent(
    "writes every run's conversation to .scarn/tasks/<taskId>/turn-<t>-attempt-<a>.md",
    async () => {
      const workspacePath = await chatWorkspace();
      const { fetch, calls } = routedFetch((route, body) =>
        route === "task-reads"
          ? taskWithRuns([FIRST, RETRY])
          : linesFor(placeOf(body)),
      );

      const output = JSON.parse(
        await getTaskTranscript({ taskId: "task-1" }, workspacePath, fetch),
      ) as { taskId: string; runs: Record<string, unknown>[] };

      expect(output.taskId).toBe("task-1");
      expect(output.runs.map((run) => run["path"])).toEqual([
        ".scarn/tasks/task-1/turn-1-attempt-1.md",
        ".scarn/tasks/task-1/turn-1-attempt-2.md",
      ]);
      expect(output.runs[0]?.["status"]).toBe("succeeded");
      const written = await readFile(
        path.join(workspacePath, ".scarn/tasks/task-1/turn-1-attempt-2.md"),
        "utf8",
      );
      expect(written).toContain("hello from run-1-2");
      expect(written).not.toContain("worker noise");
      expect(output.runs[1]?.["lineCount"]).toBe(
        written.trimEnd().split("\n").length,
      );
      expect(calls.map((call) => call.url.split("/").at(-1))).toEqual([
        "task-reads",
        "task-log-reads",
        "task-log-reads",
      ]);
      expect(calls[1]?.body).toEqual({
        claimToken: "claim-1",
        taskId: "task-1",
        turn: 1,
        attempt: 1,
      });
      expect(
        await readFile(
          path.join(workspacePath, ".scarn/tasks/.gitignore"),
          "utf8",
        ),
      ).toBe("*\n.*\n!.gitignore\n");
    },
  );

  test.concurrent(
    "writes only the run of the given turn and attempt",
    async () => {
      const workspacePath = await chatWorkspace();
      const { fetch, calls } = routedFetch(() =>
        linesFor({ turn: 3, attempt: 2 }),
      );

      const output = JSON.parse(
        await getTaskTranscript(
          { taskId: "task-1", turn: 3, attempt: 2 },
          workspacePath,
          fetch,
        ),
      ) as { runs: Record<string, unknown>[] };

      expect(output.runs).toHaveLength(1);
      expect(output.runs[0]?.["path"]).toBe(
        ".scarn/tasks/task-1/turn-3-attempt-2.md",
      );
      expect(calls).toHaveLength(1);
    },
  );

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
          ? taskWithRuns([FIRST, RETRY])
          : body["attempt"] === 1
            ? new Response(
                JSON.stringify({
                  kind: "unavailable",
                  taskRunId: runId(FIRST),
                  ...FIRST,
                  status: "failed",
                  unavailable,
                }),
              )
            : linesFor(RETRY),
      );

      const output = JSON.parse(
        await getTaskTranscript({ taskId: "task-1" }, workspacePath, fetch),
      ) as { runs: Record<string, unknown>[] };

      expect(output.runs[0]).toEqual({
        turn: 1,
        attempt: 1,
        status: "failed",
        unavailable,
      });
      expect(output.runs[1]?.["path"]).toBe(
        ".scarn/tasks/task-1/turn-1-attempt-2.md",
      );
    },
  );

  test.concurrent("returns a refused Task read as a message", async () => {
    const workspacePath = await chatWorkspace();
    const { fetch } = routedFetch(
      () =>
        new Response(JSON.stringify({ title: "Not found" }), { status: 404 }),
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

  test.concurrent.each([
    { turn: 0, attempt: 1 },
    { turn: 1, attempt: 1.5 },
    { turn: 1 },
    { attempt: 1 },
  ])(
    "refuses a run place %o that isn't two positive integers",
    async (place) => {
      const workspacePath = await chatWorkspace();
      const { fetch, calls } = routedFetch(() => new Response("{}"));

      expect(
        await getTaskTranscript(
          { taskId: "task-1", ...place },
          workspacePath,
          fetch,
        ),
      ).toContain(
        "give `turn` and `attempt` together as positive whole numbers",
      );
      expect(calls).toHaveLength(0);
    },
  );
});
