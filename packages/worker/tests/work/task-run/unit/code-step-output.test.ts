/**
 * Live code-step output: `CodeStepOutput`'s line and tail handling,
 * `defaultRunCodeStepCommand` against real host processes, and the path from a
 * running step to the shipped, masked log lines.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import { createUuidV7 } from "../../../../src/common/contracts/uuid-v7";
import {
  CodeStepOutput,
  MAX_OUTPUT_LINE_LENGTH,
  OMITTED_LINE_NOTE,
  OMITTED_OUTPUT_NOTE,
  OUTPUT_TAIL_LENGTH,
} from "../../../../src/work/task-run/application/code-step-output";
import {
  defaultRunCodeStepCommand,
  executeCodeStep,
} from "../../../../src/work/task-run/application/execute-code-step";
import { startProcessClaimedTaskRun } from "../../../../src/work/task-run/application/process-claimed-task-run";
import { TaskLogStreaming } from "../../../../src/work/task-run/application/start-task-log-streaming";
import type { TaskLogLine } from "../../../../src/work/task-run/contracts/process-project-work-types";
import {
  projectId,
  requestedByUserId,
  taskRunId,
} from "./helpers/claimed-task-fixtures";
import { buildCodeStepDeps } from "./helpers/code-step-deps";

function collect(
  chunks: readonly string[],
  secretValues: readonly string[] = [],
) {
  const lines: string[] = [];
  const output = new CodeStepOutput({
    onLine: (line) => lines.push(line),
    secretValues,
  });
  for (const chunk of chunks) output.write(chunk);
  output.end();
  return { lines, tail: output.tail() };
}

function createLogStream() {
  const sent: TaskLogLine[] = [];
  const logStream = new TaskLogStreaming({
    workerClient: {
      appendTaskLogs: (input) => {
        sent.push(...input.lines);
        return Promise.resolve({ nextOffset: input.lines.at(-1)?.seq ?? 0 });
      },
    },
    logger: { debug: () => {}, log: () => {}, error: () => {} },
    taskRunId: createUuidV7(),
    claimToken: "claim-token",
  });
  return { sent, logStream };
}

describe("CodeStepOutput", () => {
  test("joins lines across chunks, strips CRLF, keeps blank lines and a last line without a newline", () => {
    const { lines, tail } = collect(["one\r", "\ntw", "o\n\nthree"]);

    expect(lines).toEqual(["one", "two", "", "three"]);
    expect(tail).toBe("one\r\ntwo\n\nthree");
  });

  test("replaces an overlong line with one note and resumes at the next line", () => {
    const half = "x".repeat(MAX_OUTPUT_LINE_LENGTH / 2);
    const { lines } = collect([half, half, "x", half, "\nnext\n"]);

    expect(lines).toEqual([OMITTED_LINE_NOTE, "next"]);
  });

  test("keeps only the end of long output in the tail", () => {
    const { tail } = collect([
      "start",
      ...Array.from({ length: 10 }, () => "y".repeat(OUTPUT_TAIL_LENGTH)),
      "the end",
    ]);

    expect(tail.startsWith(`${OMITTED_OUTPUT_NOTE}\n`)).toBe(true);
    expect(tail.endsWith("the end")).toBe(true);
    expect(tail.length).toBeLessThanOrEqual(
      OUTPUT_TAIL_LENGTH + OMITTED_OUTPUT_NOTE.length + 1,
    );
  });

  test("drops the rest of a secret the tail's cut lands in", () => {
    const { tail } = collect(
      [`secret-value${"z".repeat(OUTPUT_TAIL_LENGTH - 5)}`],
      ["secret-value"],
    );

    expect(tail).toBe(
      `${OMITTED_OUTPUT_NOTE}\n${"z".repeat(OUTPUT_TAIL_LENGTH - 5)}`,
    );
  });

  test("survives a listener that throws", () => {
    const output = new CodeStepOutput({
      onLine: () => {
        throw new Error("listener failed");
      },
    });

    expect(() => {
      output.write("a\nb");
      output.end();
    }).not.toThrow();
    expect(output.tail()).toBe("a\nb");
  });
});

describe("defaultRunCodeStepCommand output", () => {
  test("reports each line with its stream while the process is still running", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "scarn-live-"));
    try {
      const lines: string[] = [];
      const marker = path.join(directory, "seen");
      const result = await defaultRunCodeStepCommand({
        runtimeContainerId: null,
        shellCommand:
          'echo first; n=0; while [ ! -e "$MARKER" ] && [ $n -lt 100 ]; do sleep 0.05; n=$((n+1)); done; [ -e "$MARKER" ] || exit 9; echo problem 1>&2',
        env: { MARKER: marker },
        onOutputLine: (stream, line) => {
          lines.push(`${stream}:${line}`);
          if (line === "first") void Bun.write(marker, "");
        },
      });

      expect(result.exitCode).toBe(0);
      expect(lines).toEqual(["stdout:first", "stderr:problem"]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("decodes a UTF-8 character split across writes", async () => {
    const lines: string[] = [];
    await defaultRunCodeStepCommand({
      runtimeContainerId: null,
      shellCommand: "printf '\\303'; sleep 0.2; printf '\\251\\n'",
      onOutputLine: (_stream, line) => lines.push(line),
    });

    expect(lines).toEqual(["é"]);
  });

  test("succeeds with more than 1 MB of output", async () => {
    let count = 0;
    const result = await defaultRunCodeStepCommand({
      runtimeContainerId: null,
      shellCommand:
        "awk 'BEGIN { for (i = 0; i < 40000; i++) print \"a line of about fifty characters, more or less, ok\" }'",
      onOutputLine: () => {
        count += 1;
      },
    });

    expect(result.exitCode).toBe(0);
    expect(count).toBe(40_000);
  });

  test("a throwing callback doesn't fail the command", async () => {
    const result = await defaultRunCodeStepCommand({
      runtimeContainerId: null,
      shellCommand: "echo hi",
      onOutputLine: () => {
        throw new Error("listener failed");
      },
    });

    expect(result).toEqual({ exitCode: 0, stdout: "hi\n", stderr: "" });
  });

  test("keeps the exit code, and redacts env values when stderr is empty", async () => {
    const result = await defaultRunCodeStepCommand({
      runtimeContainerId: null,
      shellCommand: "exit 7 # token-value",
      env: { TOKEN: "token-value" },
    });

    expect(result.exitCode).toBe(7);
    expect(result.stderr).toContain("exit 7 # ***");
    expect(result.stderr).not.toContain("token-value");
  });

  test("a signal is a non-zero result that names it", async () => {
    const result = await defaultRunCodeStepCommand({
      runtimeContainerId: null,
      shellCommand: "kill -KILL $$",
    });

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("SIGKILL");
  });

  test("a process that can't start is a non-zero result", async () => {
    const result = await defaultRunCodeStepCommand({
      runtimeContainerId: "container-123",
      shellCommand: "true",
      env: { PATH: "/nonexistent" },
    });

    expect(result.exitCode).toBe(1);
    expect(result.stderr).not.toBe("");
  });
});

test("the failure message carries the end of stderr, then of stdout", async () => {
  const workspacePath = await mkdtemp(path.join(os.tmpdir(), "scarn-tail-"));
  try {
    let caught: unknown;
    try {
      await executeCodeStep(
        {
          environment: {
            workspacePath,
            workspaceFolder: workspacePath,
            runtimeContainerId: null,
          },
          entrypointJson: { sourceFile: "steps/test.ts" },
          stepKey: "test",
          declaredErrors: [],
          inputJson: null,
        },
        {
          runCommand: () =>
            defaultRunCodeStepCommand({
              runtimeContainerId: null,
              shellCommand:
                "awk 'BEGIN { for (i = 0; i < 200000; i++) print \"filler\" }'; echo out-end; echo err-end 1>&2; exit 3",
            }),
        },
      );
    } catch (error) {
      caught = error;
    }

    const { message } = caught as Error;
    expect(message).toContain(
      `(exit code 3) for steps/test.ts (step "test"): err-end\n${OMITTED_OUTPUT_NOTE}\n`,
    );
    expect(message.endsWith("out-end")).toBe(true);
  } finally {
    await rm(workspacePath, { recursive: true, force: true });
  }
});

test("a claimed code step's output ships in order, leveled, with its secret and bridge token masked", async () => {
  const workspacePath = await mkdtemp(path.join(os.tmpdir(), "scarn-ship-"));
  const { sent, logStream } = createLogStream();
  try {
    const { deps, tracker } = buildCodeStepDeps({
      workspacePath,
      entrypointJson: { sourceFile: "steps/test.ts" },
      envJson: [
        {
          name: "API_TOKEN",
          source: "inherit",
          from: "API_TOKEN",
          secret: true,
          optional: false,
          applies: "agent",
        },
      ],
      mcpCalls: {
        servers: {},
        env: {},
        placement: { kind: "host", workspaceDir: workspacePath },
      },
      openMcpBridgeSession: () =>
        Promise.resolve({
          endpoint: "http://127.0.0.1:4321",
          token: "bridge-token-value",
          runArgs: [],
          pool: { call: () => Promise.reject(new Error("unused")) },
          stop: () => Promise.resolve(),
        }),
      runCodeStepCommand: (command) =>
        defaultRunCodeStepCommand({
          ...command,
          runtimeContainerId: null,
          shellCommand:
            'echo "token $API_TOKEN"; sleep 0.2; echo "bridge $SCARN_MCP_BRIDGE_TOKEN" 1>&2; sleep 0.2; echo done',
        }),
    });

    await startProcessClaimedTaskRun(
      {
        projectId,
        requestedByUserId,
        claim: { task: { id: taskRunId }, claimToken: "claim-token" },
        leaseDurationSeconds: 30,
        localEnvVars: { API_TOKEN: "api-token-value" },
      },
      deps,
      deps.workerClient,
      tracker,
      logStream,
    );
    await logStream.stop();

    expect(
      sent.map(({ stream, level, content }) => ({ stream, level, content })),
    ).toEqual([
      { stream: "worker", level: "info", content: "token ***" },
      { stream: "worker", level: "warn", content: "bridge ***" },
      { stream: "worker", level: "info", content: "done" },
    ]);
  } finally {
    await logStream.stop();
    await rm(workspacePath, { recursive: true, force: true });
  }
});
