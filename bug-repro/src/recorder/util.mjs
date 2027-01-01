import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";

export class Interrupted extends Error {}

export async function until(check, what, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await delay(25);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

/** Runs `work` with a signal that aborts on SIGINT or SIGTERM, so it can clean up. */
export async function interruptible(work) {
  const controller = new AbortController();
  const stop = (name) =>
    controller.abort(new Interrupted(`Interrupted by ${name}`));
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    return await work(controller.signal);
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

/** Stops waiting for `promise` once the signal aborts. */
export function abortable(promise, signal) {
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      if (signal.aborted) reject(signal.reason);
      signal.addEventListener("abort", () => reject(signal.reason), {
        once: true,
      });
    }),
  ]);
}

/** Playwright's own signal handlers would exit before a recording is saved. */
export function launchBrowser(args = []) {
  return chromium.launch({
    args,
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
  });
}

export const missingTool = (name, error) =>
  error.code === "ENOENT"
    ? new Error(`${name} was not found. Run \`bug-repro doctor\`.`)
    : error;

export const firstLine = (error) =>
  String(error?.message ?? error).split("\n")[0];
