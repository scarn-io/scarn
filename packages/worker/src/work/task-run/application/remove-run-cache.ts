import { rm } from "node:fs/promises";
import path from "node:path";

/**
 * Workspace-relative directory where the opencode plugin caches reads for one
 * run (mirrors `RUN_CACHE_RELATIVE_DIR` in `@scarn/opencode-plugin`).
 */
export const RUN_CACHE_RELATIVE_DIR = ".scarn/cache";

/**
 * Empties the plugin's per-run cache so each run, including a continuation
 * that reuses its workspace, starts with no cached reads.
 */
export async function removeRunCache(workspacePath: string): Promise<void> {
  await rm(path.join(workspacePath, RUN_CACHE_RELATIVE_DIR), {
    recursive: true,
    force: true,
  });
}
