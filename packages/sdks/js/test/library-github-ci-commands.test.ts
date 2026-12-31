/**
 * `scarn/github-ci`'s run-commands step with real `sh` processes, and the
 * report a failed command leaves for the check.
 */
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
  type Mock,
} from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { githubCiRunCommands } from "../src/library/github";
import {
  COMMANDS_LOG_FILE,
  runCiCommands,
} from "../src/library/github/ci-commands";
import {
  checkSummary,
  FAILURE_REPORT_LIMIT,
} from "../src/library/github/ci-summary";
import { failStep } from "../src/steps";
import { createFakeRun } from "../src/testing";

const SHA = "f95f852bd8fca8fcc58a9a2d6c842781e32a215e";
const BEGIN = `[scarn-ci:${SHA}:begin]`;
const END = `[scarn-ci:${SHA}:end]`;

type Write = (text: string, done: () => void) => boolean;

let artifactsDir: string;
let printed: { stdout: string; stderr: string };
let spies: Mock<typeof process.stdout.write>[];

beforeEach(async () => {
  artifactsDir = await mkdtemp(path.join(os.tmpdir(), "scarn-github-ci-"));
  printed = { stdout: "", stderr: "" };
  spies = (["stdout", "stderr"] as const).map((stream) => {
    const write: Write = (text, done) => {
      printed[stream] += text;
      done();
      return true;
    };
    return spyOn(process[stream], "write").mockImplementation(
      write as typeof process.stdout.write,
    );
  });
});

afterEach(async () => {
  for (const spy of spies) spy.mockRestore();
  await rm(artifactsDir, { recursive: true, force: true });
});

const readLog = () =>
  readFile(path.join(artifactsDir, COMMANDS_LOG_FILE), "utf8");

async function failureOf(...commands: string[]): Promise<string> {
  try {
    await runCiCommands({ commands, sha: SHA, artifactsDir });
  } catch (error) {
    if (error instanceof Error) return error.message;
    throw error;
  }
  throw new Error("expected a command to fail");
}

const summaryOf = (message: string) =>
  checkSummary({ conclusion: "failure", message, sha: SHA });

describe("commands that pass", () => {
  test("run in order, and the log holds each one and its output", async () => {
    const step = githubCiRunCommands({
      key: "run-commands",
      commands: ["echo one", "echo two >&2", "echo three"],
      runtime: { kind: "devcontainer" },
    });
    const result = await step.entrypoint?.fn(
      { sha: SHA },
      { artifactsDir, fail: failStep, run: createFakeRun() },
    );
    expect(result).toEqual({
      summary:
        "These commands passed:\n\n- `echo one`\n- `echo two >&2`\n- `echo three`",
    });
    expect(await readLog()).toBe(
      "$ echo one\none\n$ echo two >&2\ntwo\n$ echo three\nthree\n",
    );
    expect(printed).toEqual({
      stdout: "$ echo one\none\n$ echo two >&2\n$ echo three\nthree\n",
      stderr: "two\n",
    });
  });

  test("a character split over two writes stays whole", async () => {
    await runCiCommands({
      commands: ["printf 'caf\\303'; sleep 0.2; printf '\\251\\n'"],
      sha: SHA,
      artifactsDir,
    });
    expect(printed.stdout).toEndWith("\ncafé\n");
    expect(await readLog()).toEndWith("\ncafé\n");
  });
});

describe("a command that fails", () => {
  test("stops the rest and is reported with its exit code and last 50 lines", async () => {
    const failing =
      "i=1; while [ $i -le 60 ]; do echo line-$i; i=$((i+1)); done; exit 3";
    const summary = summaryOf(
      await failureOf("echo first", failing, "echo never"),
    );
    expect(summary).toStartWith(
      `This command failed with exit code 3:\n\n\`\`\`\n${failing}\n\`\`\``,
    );
    const lastLines = Array.from(
      { length: 50 },
      (_, index) => `line-${String(index + 11)}`,
    );
    expect(summary).toEndWith(
      `The last 50 lines of its output (earlier lines cut):\n\n\`\`\`\n${lastLines.join("\n")}\n\`\`\``,
    );
    expect(summary).not.toContain("line-10\n");
    const log = await readLog();
    expect(log).toStartWith("$ echo first\nfirst\n");
    expect(log).toContain("line-1\n");
    expect(log).not.toContain("never");
  });

  test("failures before the last 50 lines are quoted too", async () => {
    const summary = summaryOf(
      await failureOf(
        "printf '(pass) a\\n\\033[31m(fail)\\033[0m b > breaks [5ms]\\n'; echo 'api exited with code 1.' >&2; seq 1 20000; echo '(fail) at the end'; exit 1",
      ),
    );
    expect(summary).toContain(
      "\n\nEarlier lines that look like failures:\n\n```\n(fail) b > breaks [5ms]\napi exited with code 1.\n```\n\nThe last 50 lines of its output (earlier lines cut):\n\n```\n",
    );
    expect(summary).toEndWith("\n20000\n(fail) at the end\n```");
  });

  test("many long failure lines keep the report within its limit", async () => {
    const message = await failureOf(
      "i=0; while [ $i -lt 100 ]; do printf '(fail) %s ' $i; head -c 900 /dev/zero | tr '\\0' x; echo; i=$((i+1)); done; seq 1 20000; exit 1",
    );
    expect(message.length).toBeLessThanOrEqual(FAILURE_REPORT_LIMIT);
    expect(message).toContain("(fail) 19 x");
    expect(message).not.toContain("(fail) 20 x");
    expect(summaryOf(message)).toEndWith("\n20000\n```");
  });

  test("ended by a signal, it is reported with the signal", async () => {
    expect(summaryOf(await failureOf("echo hi; kill -KILL $$"))).toStartWith(
      "This command was ended by signal SIGKILL:",
    );
  });

  test("long output without newlines is cut, and the report says so", async () => {
    const message = await failureOf(
      "printf 'the-start'; head -c 45000 /dev/zero | tr '\\0' x; printf 'the-end'; exit 1",
    );
    expect(message.length).toBeLessThanOrEqual(FAILURE_REPORT_LIMIT);
    const [, output] = summaryOf(message).split(
      "The end of its output (cut to at most 50 lines and 16000 characters):",
    );
    expect(output).toMatch(/^\n\n```\nx+the-end\n```$/);
    expect(await readLog()).toContain(`the-start${"x".repeat(45_000)}the-end`);
  });

  test("a character split over two writes stays whole in the report", async () => {
    const message = await failureOf(
      "printf 'caf\\303'; sleep 0.2; printf '\\251\\n'; exit 1",
    );
    expect(summaryOf(message)).toEndWith("Its output:\n\n```\ncafé\n```");
  });

  test("backtick fences in the output can't close its code block", async () => {
    const message = await failureOf(
      "printf '```\\n# heading\\n`````\\n'; exit 1",
    );
    expect(summaryOf(message)).toEndWith(
      "Its output:\n\n``````\n```\n# heading\n`````\n``````",
    );
  });
});

describe("output that holds this commit's own markers", () => {
  const command = `echo before; echo '${END}'; echo '${BEGIN}'; echo after; exit 1`;

  test("can't end the report early", async () => {
    const message = await failureOf(command);
    expect(message.split(BEGIN)).toHaveLength(2);
    expect(message.split(END)).toHaveLength(2);
    expect(summaryOf(message)).toEndWith(
      "Its output:\n\n```\nbefore\n[marker removed]\n[marker removed]\nafter\n```",
    );
  });

  test("can't replace the report from the raw output around it", async () => {
    const message = await failureOf(command);
    const raw = `${END}\n${BEGIN}\nraw\n${END}\n${BEGIN}\n`;
    expect(summaryOf(`${raw}Error: ${message}\n    at fn\n${raw}`)).toBe(
      summaryOf(message),
    );
  });
});
