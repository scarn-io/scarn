/**
 * Runs `scarn/github-ci`'s commands. Output is streamed as it arrives and only
 * its end and a few failure lines are held in memory: each stream is read again
 * only once its last chunk is written.
 *
 * Node's modules are imported when a command runs, since the server loads this
 * file too, to build the library catalog.
 */
import type { Readable } from "node:stream";
import {
  commandFailureMessage,
  FAILURE_REPORT_LIMIT,
  FailureLines,
  keepEnd,
  type CommandExit,
} from "./ci-summary";

export const COMMANDS_LOG_FILE = "commands.log";

type OutputStream = "stdout" | "stderr";

/** Writes a piece of output everywhere it goes; resolves once it is written. */
type WriteOutput = (stream: OutputStream, text: string) => Promise<void>;

/** The end of what a command printed, at most twice the limit while it runs. */
class OutputTail {
  private recent = "";
  private dropped = false;

  add(text: string): void {
    this.recent += text;
    if (this.recent.length > 2 * FAILURE_REPORT_LIMIT) {
      this.recent = keepEnd(this.recent, FAILURE_REPORT_LIMIT);
      this.dropped = true;
    }
  }

  get text(): string {
    return this.recent;
  }

  get isCut(): boolean {
    return this.dropped;
  }
}

function writeToProcess(stream: OutputStream, text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    process[stream].write(text, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

/** Passes on `source` as text, keeping a character split over two chunks whole. */
async function forward(
  source: Readable,
  onText: (text: string) => Promise<void>,
): Promise<void> {
  source.setEncoding("utf8");
  for await (const text of source) {
    await onText(text as string);
  }
}

async function runCommand(
  command: string,
  write: WriteOutput,
): Promise<{ exit: CommandExit; tail: OutputTail; failures: string[] }> {
  const { spawn } = await import("node:child_process");
  const tail = new OutputTail();
  const failures = { stdout: new FailureLines(), stderr: new FailureLines() };
  const child = spawn("sh", ["-e", "-c", command], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  const closed = new Promise<CommandExit>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => {
      resolve({ code, signal });
    });
  });
  const pass = (stream: OutputStream) => (text: string) => {
    tail.add(text);
    failures[stream].add(text);
    return write(stream, text);
  };
  try {
    const [exit] = await Promise.all([
      closed,
      forward(child.stdout, pass("stdout")),
      forward(child.stderr, pass("stderr")),
    ]);
    return {
      exit,
      tail,
      failures: [...failures.stdout.lines, ...failures.stderr.lines],
    };
  } catch (error) {
    child.kill("SIGKILL");
    throw error;
  }
}

/**
 * Runs each command with `sh -e` in the current directory, in order, and
 * throws at the first that fails. Output goes to this process's stdout and
 * stderr and to `commands.log` in `artifactsDir`.
 */
export async function runCiCommands(input: {
  readonly commands: readonly string[];
  readonly sha: string;
  readonly artifactsDir: string;
}): Promise<void> {
  const { open } = await import("node:fs/promises");
  const path = await import("node:path");
  const log = await open(path.join(input.artifactsDir, COMMANDS_LOG_FILE), "w");
  let written = Promise.resolve();
  const write: WriteOutput = (stream, text) => {
    written = written.then(async () => {
      await log.appendFile(text);
      await writeToProcess(stream, text);
    });
    return written;
  };
  try {
    for (const command of input.commands) {
      await write("stdout", `$ ${command}\n`);
      const { exit, tail, failures } = await runCommand(command, write);
      if (exit.code !== 0) {
        throw new Error(
          commandFailureMessage({
            sha: input.sha,
            command,
            exit,
            output: tail.text,
            outputCut: tail.isCut,
            failureLines: failures,
          }),
        );
      }
    }
  } finally {
    await log.close();
  }
}
