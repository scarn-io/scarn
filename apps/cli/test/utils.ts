import { spyOn } from "bun:test";
import { resolve } from "node:path";
import type { BaseReporter } from "../src/lib/reporter-types";

export const cliProjectRoot = resolve(import.meta.dir, "..");
export const cliEntrypoint = resolve(cliProjectRoot, "src/index.ts");

export interface SpawnResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

export interface RunOptions {
  readonly cwd?: string;
  readonly env?: NodeJS.ProcessEnv;
}

/**
 * Spawn `command` asynchronously and collect its output. stdout and stderr
 * are drained alongside `exited` so large output can't deadlock on a full
 * pipe buffer.
 */
export async function runCommand(
  command: readonly string[],
  options?: RunOptions,
): Promise<SpawnResult> {
  const proc = Bun.spawn([...command], {
    cwd: options?.cwd ?? cliProjectRoot,
    env: { ...process.env, ...options?.env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr, exitCode: proc.exitCode ?? 1 };
}

/** Run the CLI from source (`bun run src/index.ts ...args`). */
export function runCli(
  args: readonly string[],
  options?: RunOptions,
): Promise<SpawnResult> {
  return runCommand([process.execPath, "run", cliEntrypoint, ...args], options);
}

type ConsoleMethod = "log" | "info" | "warn" | "error";

/**
 * Run the CLI's `run()` in this process, capturing what it writes to stdout
 * and stderr (including yargs' console output) and the exit code it returns.
 * Much faster than {@link runCli}, but shares this process's env, cwd and
 * module state, so keep it to help and argument-parsing checks.
 */
export async function runCliInProcess(
  args: readonly string[],
): Promise<SpawnResult> {
  const { run } = await import("../src/cli");
  const stdout: string[] = [];
  const stderr: string[] = [];
  const capture =
    (sink: string[]) =>
    (chunk: string | Uint8Array): boolean => {
      sink.push(
        typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk),
      );
      return true;
    };
  const captureLine =
    (sink: string[]) =>
    (...values: readonly string[]): void => {
      sink.push(`${values.join(" ")}\n`);
    };
  const consoleSinks: Record<ConsoleMethod, string[]> = {
    log: stdout,
    info: stdout,
    warn: stderr,
    error: stderr,
  };

  const originalIsTty = process.stdout.isTTY;
  process.stdout.isTTY = false;
  const spies = [
    spyOn(process.stdout, "write").mockImplementation(capture(stdout)),
    spyOn(process.stderr, "write").mockImplementation(capture(stderr)),
    ...(Object.keys(consoleSinks) as ConsoleMethod[]).map((method) =>
      spyOn(console, method).mockImplementation(
        captureLine(consoleSinks[method]),
      ),
    ),
  ];

  try {
    const exitCode = await run(args);
    return { stdout: stdout.join(""), stderr: stderr.join(""), exitCode };
  } finally {
    for (const spy of spies) spy.mockRestore();
    process.stdout.isTTY = originalIsTty;
  }
}

// eslint-disable-next-line no-control-regex
const ANSI_PATTERN = /\u001B\[[0-9;]*m/g;

/**
 * Strip ANSI escape (color) codes from a string. The `PlainReporter` shouldn't
 * emit color, but be defensive so assertions match the raw text either way.
 */
export function stripAnsi(value: string): string {
  return value.replace(ANSI_PATTERN, "");
}

/**
 * Split a reporter's stderr output into trimmed, non-empty, ANSI-stripped lines.
 */
export function reporterLines(stderr: string): string[] {
  return stripAnsi(stderr)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/**
 * True if any reporter line on stderr contains the given substring
 * (ANSI-stripped). This is the primary assertion helper for human output.
 */
export function hasReporterLine(stderr: string, substring: string): boolean {
  return reporterLines(stderr).some((line) => line.includes(substring));
}

/** One reporter call: which method, and what it was passed. */
export type RecordedReport = { method: string; message: string };

/**
 * A {@link BaseReporter} that records instead of rendering, for the command tails
 * and preflights whose behaviour is a sequence of reporter calls rather than
 * anything on a terminal.
 *
 * `calls` and `tasks` are separate because the assertions are: `calls` is the
 * message stream (did the user get told?), `tasks` is the spinner lifecycle (did
 * the step resolve, and did it succeed or fail?). Both preserve order, which is
 * usually the point — a block has to be closed before a child takes the tty.
 */
export function createReporterRecorder(): {
  reporter: BaseReporter;
  calls: RecordedReport[];
  tasks: RecordedReport[];
} {
  const calls: RecordedReport[] = [];
  const tasks: RecordedReport[] = [];
  const push = (method: string) => (message: string) => {
    calls.push({ method, message });
  };
  const pushTask = (method: string) => (message?: string) => {
    tasks.push({ method, message: message ?? "" });
  };
  return {
    calls,
    tasks,
    reporter: {
      start: push("start"),
      finish: push("finish"),
      startActivity: (message: string) => {
        tasks.push({ method: "startActivity", message });
        return {
          update: pushTask("update"),
          succeed: pushTask("succeed"),
          fail: pushTask("fail"),
        };
      },
      info: push("info"),
      success: push("success"),
      warn: push("warn"),
      error: push("error"),
    },
  };
}

/** The `message` of each recorded call, in order. */
export const reportedMessages = (calls: readonly RecordedReport[]): string[] =>
  calls.map((call) => call.message);

/** The `method` of each recorded call, in order. */
export const reportedMethods = (calls: readonly RecordedReport[]): string[] =>
  calls.map((call) => call.method);
