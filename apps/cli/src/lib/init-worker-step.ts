import type { BaseReporter } from "./reporter-types";

/**
 * `init`'s worker step: start the background worker for the linked project —
 * the `scarn work` path — so pipeline runs have a machine to run on, unless
 * `--no-worker`. It names the machine the way the web app shows it (the
 * hostname).
 *
 * It runs whether or not an AI provider is connected: the worker comes online
 * either way, and the step says it can't run tasks until one is. It never
 * fails `init`: the project is already linked, so a worker that won't start
 * is reported with the command to retry it.
 */

export interface InitWorkerPorts {
  /** Start the worker if needed and add the project to it. */
  startWorker(): Promise<{ error: string | null }>;
  /** The name this machine reports to Scarn. */
  machineName(): string;
}

export type InitWorkerStepResult =
  | { status: "running"; machineName: string }
  | { status: "skipped" }
  | { status: "failed" };

export const WORKER_SKIPPED_LINE =
  "Skipped starting the worker (--no-worker). Run `scarn work` to start it.";

export const WORKER_NEEDS_AI_LINE =
  "The worker can't run tasks until an AI provider is connected. Run `scarn init` again to connect one.";

export function workerRunningMessage(machineName: string): string {
  return `Worker running on ${machineName}`;
}

export async function runInitWorkerStep(input: {
  worker: boolean;
  aiConnected: boolean;
  reporter: BaseReporter;
  ports: InitWorkerPorts;
}): Promise<InitWorkerStepResult> {
  const { reporter, ports } = input;
  if (!input.worker) {
    reporter.info(WORKER_SKIPPED_LINE);
    return { status: "skipped" };
  }

  const machineName = ports.machineName();
  const task = reporter.startActivity("Starting the worker…");
  let started: { error: string | null };
  try {
    started = await ports.startWorker();
  } catch (error) {
    task.fail("Could not start the worker");
    reporter.warn(
      `${error instanceof Error ? error.message : String(error)} Run \`scarn work\` from this repository to try again.`,
    );
    return { status: "failed" };
  }
  task.succeed(workerRunningMessage(machineName));
  if (started.error !== null) {
    reporter.warn(
      `The project could not start on the worker yet: ${started.error}. The worker retries it on its own.`,
    );
  }
  if (!input.aiConnected) {
    reporter.warn(WORKER_NEEDS_AI_LINE);
  }
  return { status: "running", machineName };
}
