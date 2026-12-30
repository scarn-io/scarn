/**
 * Runs a code step's shell command, in its container or on the host, and
 * reports what it prints as it runs.
 */
import { spawn } from "node:child_process";
import {
  buildDockerEnvByName,
  dockerProcessEnv,
} from "../../../runtime/runtime-service/infra/docker-env-flags";
import { CodeStepOutput } from "./code-step-output";

/** Hears each line a code step prints, without its line ending, as it arrives. */
export type OnCodeStepOutputLine = (
  stream: "stdout" | "stderr",
  line: string,
) => void;

/** `stdout` and `stderr` may hold only the end of what the step printed. */
export type RunCodeStepCommandResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

/**
 * Injectable command-runner seam, mirroring `process-project-work-monitor-
 * helpers.ts`'s `runDockerExec` param: unit tests inject a fake here so they
 * can assert on the constructed command without ever shelling out to a real
 * `docker`/`sh` binary.
 */
export type RunCodeStepCommand = (input: {
  runtimeContainerId: string | null;
  shellCommand: string;
  /** Extra environment for the runner process; see `ExecuteCodeStepInput.stepEnv`. */
  env?: Readonly<Record<string, string>> | undefined;
  onOutputLine?: OnCodeStepOutputLine | undefined;
}) => Promise<RunCodeStepCommandResult>;

function redactEnvValues(
  text: string,
  env: Readonly<Record<string, string>> | undefined,
): string {
  return Object.values(env ?? {}).reduce(
    (redacted, value) =>
      value.length > 0 ? redacted.replaceAll(value, "***") : redacted,
    text,
  );
}

/**
 * Default command runner: `docker exec [-e NAME ...] <containerId> sh -lc
 * "<cmd>"` for workspace mode, a plain `sh -lc "<cmd>"` on the host for
 * `no_workspace` mode. Either way the values travel only in the child
 * process's environment (`env` merged over `process.env`), never in argv.
 *
 * Every failure is a non-zero result, never a throw: a non-zero exit, a
 * signal, or a process that could not start (no `docker`). When the process
 * wrote nothing to stderr, a message embedding the shell command stands in for
 * it, with `env` values redacted before it can reach a failure payload.
 */
export const defaultRunCodeStepCommand: RunCodeStepCommand = async (input) => {
  const byName = buildDockerEnvByName(input.env);
  const [executable, args] =
    input.runtimeContainerId === null
      ? (["sh", ["-lc", input.shellCommand]] as const)
      : ([
          "docker",
          [
            "exec",
            ...byName.flags,
            input.runtimeContainerId,
            "sh",
            "-lc",
            input.shellCommand,
          ],
        ] as const);

  const secretValues = Object.values(byName.env);
  const { onOutputLine } = input;
  const stdout = new CodeStepOutput({
    onLine: (line) => onOutputLine?.("stdout", line),
    secretValues,
  });
  const stderr = new CodeStepOutput({
    onLine: (line) => onOutputLine?.("stderr", line),
    secretValues,
  });

  try {
    const { code, signal } = await new Promise<{
      code: number | null;
      signal: NodeJS.Signals | null;
    }>((resolve, reject) => {
      const child = spawn(executable, [...args], {
        env: dockerProcessEnv(byName),
        stdio: ["ignore", "pipe", "pipe"],
      });
      child.stdout.setEncoding("utf8").on("data", (text: string) => {
        stdout.write(text);
      });
      child.stderr.setEncoding("utf8").on("data", (text: string) => {
        stderr.write(text);
      });
      child.once("error", reject);
      child.once("close", (code, signal) => {
        resolve({ code, signal });
      });
    });
    stdout.end();
    stderr.end();
    if (code === 0) {
      return { exitCode: 0, stdout: stdout.tail(), stderr: stderr.tail() };
    }
    const failure =
      stderr.tail() ||
      redactEnvValues(
        `Command failed: ${[executable, ...args].join(" ")}`,
        input.env,
      );
    return {
      exitCode: code ?? 1,
      stdout: stdout.tail(),
      stderr: signal
        ? `${failure.trimEnd()}\nTerminated by signal ${signal}`
        : failure,
    };
  } catch (error) {
    stdout.end();
    stderr.end();
    return {
      exitCode: 1,
      stdout: stdout.tail(),
      stderr:
        stderr.tail() ||
        redactEnvValues(
          error instanceof Error ? error.message : String(error),
          input.env,
        ),
    };
  }
};
