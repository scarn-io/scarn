import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { runWorkDryRun } from "../src/commands/work-dry-run";
import { CliError } from "../src/lib/cli-error";

/**
 * `scarn work --dry-run` reports failures by throwing, so `run()` in `cli.ts`
 * records telemetry and picks the exit code; it never calls `process.exit`.
 */
describe("runWorkDryRun", () => {
  test("throws a no_project_id CliError when no project is configured", async () => {
    const dir = mkdtempSync(resolve(tmpdir(), "scarn-dry-run-"));
    const originalCwd = process.cwd();
    process.chdir(dir);
    try {
      const dryRun = runWorkDryRun({ baseUrl: "https://example.com" });

      await expect(dryRun).rejects.toThrow(CliError);
      await expect(dryRun).rejects.toMatchObject({ code: "no_project_id" });
    } finally {
      process.chdir(originalCwd);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
