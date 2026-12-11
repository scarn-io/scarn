/**
 * The run cache (`.scarn/cache`), which the agent's tools fill during a run,
 * is never committed to a work branch. Runs {@link GitCliCommitPushService}
 * against a REAL temp git repo.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import { GitCliCommitPushService } from "../../../../src/runtime/runtime-service/infra/git-cli-commit-push-service";
import { WORK_BRANCH_EXCLUDE_PATHS } from "../../../../src/work/task-run/infra/work-branch-manager";
import { git, writeRepoFile } from "../unit/git-test-fixtures";

describe("GitCliCommitPushService run cache", () => {
  test("commitAll leaves files inside the run cache directory out of the commit", async () => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), "git-run-cache-"));
    try {
      await git(workspace, ["init", "-b", "main"]);
      await git(workspace, ["config", "user.email", "workspace@scarn.io"]);
      await git(workspace, ["config", "user.name", "Workspace"]);
      await writeRepoFile(workspace, "README.md", "hello\n");
      await git(workspace, ["add", "-A"]);
      await git(workspace, ["commit", "--no-gpg-sign", "-m", "init"]);

      const service = new GitCliCommitPushService();
      await service.createBranch({
        workspacePath: workspace,
        branchName: "scarn/step-cache",
      });
      await writeRepoFile(workspace, "src/app.ts", "export const x = 1;\n");
      await writeRepoFile(workspace, ".scarn/cache/work-item.json", "{}\n");

      const result = await service.commitAll({
        workspacePath: workspace,
        message: "scarn: task cache",
        excludePaths: WORK_BRANCH_EXCLUDE_PATHS,
      });
      expect(result.committed).toBe(true);

      const committedFiles = await git(workspace, [
        "show",
        "--name-only",
        "--pretty=format:",
        "HEAD",
      ]);
      expect(committedFiles).toContain("src/app.ts");
      expect(committedFiles).not.toContain(".scarn/cache");
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  }, 15_000);
});
