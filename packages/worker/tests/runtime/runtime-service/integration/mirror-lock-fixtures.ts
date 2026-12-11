/**
 * Helpers for git-cli-mirror-cache-locking.test.ts: plant and inspect the
 * on-disk mirror lock, and wait on lock events instead of fixed sleeps.
 */
import { mkdir, readdir, readFile, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import type { LogLine } from "../unit/git-mirror-cache-fixtures";

export type LockOwnerFile = { pid: number; createdAt: number; token?: string };

export async function plantLock(
  lockPath: string,
  owner: LockOwnerFile | null,
  ageMs = 0,
): Promise<void> {
  await mkdir(lockPath, { recursive: true });
  if (owner !== null) {
    await writeFile(path.join(lockPath, "owner.json"), JSON.stringify(owner));
  }
  if (ageMs > 0) {
    const then = new Date(Date.now() - ageMs);
    await utimes(lockPath, then, then);
  }
}

export async function readOwner(lockPath: string): Promise<LockOwnerFile> {
  const raw = await readFile(path.join(lockPath, "owner.json"), "utf8");
  return JSON.parse(raw) as LockOwnerFile;
}

export async function lockExists(lockPath: string): Promise<boolean> {
  return (await readdir(path.dirname(lockPath))).includes(
    path.basename(lockPath),
  );
}

export async function waitUntil(
  condition: () => boolean,
  description: string,
  timeoutMs = 10_000,
): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!condition()) {
    if (performance.now() > deadline) {
      throw new Error(`timed out waiting for ${description}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** True once a `prepare` call has logged that it is blocked on the lock. */
export function hasLoggedLockWait(lines: LogLine[]): boolean {
  return lines.some((l) =>
    l.message.startsWith("git-cache: waiting for mirror lock"),
  );
}
